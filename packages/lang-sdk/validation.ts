import { CronExpressionParser } from 'cron-parser';
import { type Schema, ValidationError, Validator, type ValidatorResult } from 'jsonschema';
import languageTags from 'language-tags';
import { type Promisable } from 'type-fest';

import {
  getAppInheritedRoles,
  getAppPossibleGuestPermissions,
  getAppPossiblePermissions,
  getAppRolePermissions,
} from './authorization.js';
import { BlockParamInstanceValidator } from './BasicValidator.js';
import { getAppBlocks, type IdentifiableBlock, normalizeBlockName } from './blockUtils.js';
import { partialNormalized } from './constants/index.js';
import { findPageByName } from './findPageByName.js';
import { isAppLink } from './pageUtils.js';
import {
  bottomNavigationGridArea,
  breadcrumbsGridArea,
  builtinPagesGridAreaOrder,
  getBuiltinPagesDefaultGridLayout,
  getCascadedGridTemplateAreas,
  getGridTemplateAreas,
  gridDeviceOrder,
  resendBannerGridArea,
} from './gridUtils.js';
import { isValidIconName, parseIconReference } from './icons.js';
import { iterApp, iterBlockList, type Prefix } from './iterApp.js';
import { has } from './miscellaneous.js';
import { normalize } from './normalize.js';
import { type ServerActionName, serverActions } from './serverActions.js';
import {
  type ActionDefinition,
  type AppDefinition,
  type AppMemberCurrentPatchAction,
  type AppMemberPropertiesPatchAction,
  type AppMemberRegisterAction,
  type BasicPageDefinition,
  type BlockDefinition,
  type BuiltinPagesLayoutDefinition,
  type BlockManifest,
  type CustomAppPermission,
  type DeviceGridLayoutDefinition,
  type FlowPageDefinition,
  type LoopPageDefinition,
  type PageLayoutDefinition,
  type PageDefinition,
  type PageParentDefinition,
  type ResponsiveGridLayoutDefinition,
  type SubPageDefinition,
  type TabsPageDefinition,
  PredefinedAppRole,
  predefinedAppRolePermissions,
  type ProjectImplementations,
  inferResourceUniqueFieldType,
  type ResourceGetActionDefinition,
  type WebhookActionDefinition,
  type RoleDefinition,
} from './types/index.js';

type Report = (instance: unknown, message: string, path: (number | string)[]) => void;

const allResourcePermissionPattern =
  /^\$resource:all:(get|history:get|query|create|delete|patch|update)$/;

const resourcePermissionPattern =
  /^\$resource:[^:]+:(get|history:get|query|create|delete|patch|update)$/;

const allOwnResourcePermissionPattern = /^\$resource:all:own:(get|query|delete|patch|update)$/;

const ownResourcePermissionPattern = /^\$resource:[^:]+:own:(get|query|delete|patch|update)$/;

const allResourceViewPermissionPattern = /^\$resource:all:(get|query):[^:]+$/;

const resourceViewPermissionPattern = /^\$resource:[^:]+:(get|query):[^:]+$/;

const allWebhookPermissionPattern = /^\$webhook:all:invoke$/;

const webhookPermissionPattern = /^\$webhook:[^:]+:invoke$/;

function hasResourcePermission(
  permissions: readonly CustomAppPermission[],
  resourceName: string,
  resourceAction: string,
  view: string | undefined,
): boolean {
  return permissions.some((permission) => {
    if (resourcePermissionPattern.test(permission)) {
      const [, permissionResourceName, permissionResourceAction] = permission.split(':');
      return (
        ['all', resourceName].includes(permissionResourceName) &&
        (permissionResourceAction === resourceAction ||
          (resourceAction === 'count' && permissionResourceAction === 'query'))
      );
    }

    if (ownResourcePermissionPattern.test(permission)) {
      const [, permissionResourceName, , permissionResourceAction] = permission.split(':');
      return (
        ['all', resourceName].includes(permissionResourceName) &&
        (permissionResourceAction === resourceAction ||
          (resourceAction === 'count' && permissionResourceAction === 'query'))
      );
    }

    if (view && resourceViewPermissionPattern.test(permission)) {
      const [, permissionResourceName, permissionResourceAction, permissionResourceView] =
        permission.split(':');
      return (
        ['all', resourceName].includes(permissionResourceName) &&
        permissionResourceAction === resourceAction &&
        (!permissionResourceView || permissionResourceView === view)
      );
    }

    return false;
  });
}

function validateJSONSchema(schema: Schema, prefix: Prefix, report: Report): void {
  if (schema.type !== 'object') {
    return;
  }
  // An object that only defines `additionalProperties` (an open map, e.g. a
  // dictionary of confidence scores) is a valid schema and does not need
  // `properties`. Only require `properties` when there is no `additionalProperties`.
  if (!('properties' in schema) && !schema.additionalProperties) {
    report(schema, 'is missing properties', prefix);
    return;
  }
  if (Array.isArray(schema.required)) {
    for (const [index, name] of schema.required.entries()) {
      if (!has(schema.properties, name)) {
        report(name, 'is not defined in properties', [...prefix, 'required', index]);
      }
    }
  }
  for (const [key, propertySchema] of Object.entries(schema.properties ?? {})) {
    validateJSONSchema(propertySchema, [...prefix, 'properties', key], report);
  }
  // Recurse into the `additionalProperties` sub schema so open maps are validated
  // as thoroughly as `properties`. A boolean `additionalProperties` has no sub schema.
  if (typeof schema.additionalProperties === 'object') {
    validateJSONSchema(schema.additionalProperties, [...prefix, 'additionalProperties'], report);
  }
}

/**
 * Validates the pages in the app definition to ensure there are no duplicate page names.
 *
 * @param definition The definition of the app
 * @param report A function used to report a value.
 */
function validateUniquePageNames(definition: AppDefinition, report: Report): void {
  if (!definition.pages) {
    return;
  }

  const pageNames = new Map<string, string[][]>();

  function checkPages(pages: PageDefinition[], parentPath: string[] = []): void {
    for (const page of pages) {
      const pageName = page.name;
      const normalizedPageName = normalize(page.name);
      const pagePath = [...parentPath, pageName];

      if (pageNames.has(normalizedPageName)) {
        const paths = pageNames.get(normalizedPageName)!;
        paths.push(pagePath);
        report(pageName, 'is a duplicate page name', pagePath);
      } else {
        pageNames.set(normalizedPageName, [pagePath]);
      }

      if (page.type === 'container') {
        checkPages(page.pages ?? [], pagePath);
      }
    }
  }
  checkPages(definition.pages);
}

/**
 * Iterate over the parent entries of every page, including the pages nested in a container.
 *
 * `iterApp` gives a nested page the path of the container it sits in, which is too coarse to point
 * at the `parent` of one page, so the pages are walked here instead.
 *
 * @param pages The pages to walk.
 * @param onParent Called with each parent entry, the path it lives at, and the page declaring it.
 * @param prefix The path the pages live at.
 */
function iterPageParents(
  pages: PageDefinition[],
  onParent: (entry: PageParentDefinition, path: Prefix, page: PageDefinition) => void,
  prefix: Prefix = ['pages'],
): void {
  for (const [index, page] of pages.entries()) {
    const pagePath = [...prefix, index];

    for (const [entryIndex, entry] of ([] as PageParentDefinition[])
      .concat(page.parent ?? [])
      .entries()) {
      onParent(
        entry,
        Array.isArray(page.parent) ? [...pagePath, 'parent', entryIndex] : [...pagePath, 'parent'],
        page,
      );
    }

    if (page.type === 'container') {
      iterPageParents(page.pages ?? [], onParent, [...pagePath, 'pages']);
    }
  }
}

function validatePageParents(definition: AppDefinition, report: Report): void {
  if (!definition.pages) {
    return;
  }

  // Every declared edge counts, whatever roles it is scoped to: roles overlap, so a cycle reachable
  // under any role assignment is an authoring mistake.
  function referencesItself(pageName: string, parentName: string): boolean {
    const visited = new Set<string>();
    const queue = [parentName];

    while (queue.length) {
      const name = queue.shift()!;

      if (name === pageName) {
        return true;
      }

      if (visited.has(name)) {
        continue;
      }

      visited.add(name);
      const parent = findPageByName(definition.pages, name);

      for (const entry of ([] as PageParentDefinition[]).concat(parent?.parent ?? [])) {
        queue.push(typeof entry === 'string' ? entry : entry.page);
      }
    }

    return false;
  }

  iterPageParents(definition.pages, (entry, path, page) => {
    const parentName = typeof entry === 'string' ? entry : entry.page;
    const parent = findPageByName(definition.pages, parentName);

    if (!parent) {
      report(parentName, 'refers to a page that doesn’t exist', path);
      return;
    }

    if (referencesItself(page.name, parentName)) {
      report(parentName, 'cyclically references itself', path);
      return;
    }

    if (parent.parameters?.length) {
      report(
        parentName,
        'refers to a page with parameters, which cannot be used as a parent',
        path,
      );
    }
  });
}

/**
 * Validates the blocks in the app definition to ensure there are no duplicate block names.
 *
 * A block name identifies a single block within the screen it is rendered in. A page renders one
 * of its tabs or steps at a time, so uniqueness is scoped to the block list the block belongs to.
 * The same name may be used on other pages, tabs and steps, which lets an app style the same role
 * everywhere with one rule.
 *
 * @param definition The definition of the app
 * @param report A function used to report a value.
 */
function validateUniqueBlockNames(definition: AppDefinition, report: Report): void {
  function checkBlockList(blocks: BlockDefinition[], path: Prefix): void {
    const names = new Set<string>();

    iterBlockList(
      blocks,
      {
        onBlock(block, blockPath) {
          if (block.name) {
            if (names.has(block.name)) {
              report(block.name, 'is a duplicate block name', [...blockPath, 'name']);
            } else {
              names.add(block.name);
            }
          }
        },
      },
      path,
    );
  }

  iterApp(definition, {
    onPage(page, path) {
      // Basic page
      if (page.type === 'page' || page.type === undefined) {
        checkBlockList((page as BasicPageDefinition).blocks, [...path, 'blocks']);
        return;
      }

      // Tabs page
      if (page.type === 'tabs') {
        const tabsPage = page as TabsPageDefinition;
        if (tabsPage.tabs) {
          for (const [tabId, tab] of tabsPage.tabs.entries()) {
            checkBlockList(tab.blocks, [...path, 'tabs', tabId, 'blocks']);
          }
        } else if (tabsPage.definition?.foreach) {
          checkBlockList(tabsPage.definition.foreach.blocks, [
            ...path,
            'definition',
            'foreach',
            'blocks',
          ]);
        }
        return;
      }

      // Flow page
      if (page.type === 'flow' && page.steps) {
        const flowPage = page as FlowPageDefinition;
        for (const [stepId, step] of flowPage.steps.entries()) {
          checkBlockList(step.blocks, [...path, 'steps', stepId, 'blocks']);
        }
        return;
      }

      // Loop page
      if (page.type === 'loop') {
        const loopPage = page as LoopPageDefinition;
        checkBlockList(loopPage.foreach.blocks, [...path, 'foreach', 'blocks']);
      }
    },
  });
}

function validateMembersSchema(definition: AppDefinition, report: Report): void {
  if (!definition.members?.properties) {
    return;
  }

  for (const [propertyName, propertyDefinition] of Object.entries(
    definition.members.properties ?? {},
  )) {
    // Handled by schema validation
    if (!propertyDefinition?.schema) {
      continue;
    }

    const { schema } = propertyDefinition;
    const prefix = ['members', 'properties', propertyName, 'schema'];

    validateJSONSchema(schema, prefix, report);

    if (!('type' in schema) && !('enum' in schema)) {
      report(schema, 'must define type or enum', prefix);
    }

    if ('reference' in propertyDefinition && propertyDefinition.reference) {
      const { resource: resourceName } = propertyDefinition.reference;

      const resourceDefinition = definition.resources?.[resourceName];

      if (!resourceDefinition) {
        report(resourceName, 'refers to a resource that doesn’t exist', [
          'members',
          'properties',
          propertyName,
          'reference',
          resourceName,
        ]);
      }
    }
  }
}

function validatePhoneNumberDefinition(definition: AppDefinition, report: Report): void {
  if (!definition.members?.phoneNumber) {
    return;
  }
  if (!definition.members.phoneNumber.enable && definition.members.phoneNumber.required) {
    report(definition.members.phoneNumber, 'phone number should be enabled', [
      'members',
      'phoneNumber',
      'required',
    ]);
  }
}

// XXX: Very not good nesting
function validateResourceSchemas(definition: AppDefinition, report: Report): void {
  if (!definition.resources) {
    return;
  }

  for (const [resourceName, resource] of Object.entries(definition.resources)) {
    // Handled by schema validation
    if (!resource?.schema) {
      continue;
    }

    const { enforceOrderingGroupByFields, positioning, schema } = resource;
    const resourcePrefix = ['resources', resourceName];
    const prefix = ['resources', resourceName, 'schema'];

    if (!positioning && enforceOrderingGroupByFields?.length) {
      report(enforceOrderingGroupByFields, 'must set positioning to true', [
        'resources',
        resourceName,
        'enforceOrderingGroupByFields',
      ]);
    }
    if (enforceOrderingGroupByFields?.some((item) => !item.match('^[a-zA-Z0-9]*$'))) {
      report(enforceOrderingGroupByFields, 'must be alphanumeric', [
        'resources',
        resourceName,
        'enforceOrderingGroupByFields',
      ]);
    }

    const reservedKeywords = new Set([
      'created',
      'updated',
      'author',
      'editor',
      'seed',
      'ephemeral',
      'clonable',
      'expires',
      // XXX: is position reserved?
    ]);
    const uniqueReservedKeywords = new Set([...reservedKeywords, 'id', '$created', '$updated']);

    if (reservedKeywords.has(resourceName)) {
      report(schema, 'is a reserved keyword', ['resources', resourceName]);
    }

    validateJSONSchema(schema, prefix, report);
    if (!('type' in schema)) {
      report(schema, 'must define type object', prefix);
    } else if (schema.type !== 'object') {
      report(schema.type, 'must define type object', [...prefix, 'type']);
    }
    if ('properties' in schema) {
      for (const [propertyName, propertySchema] of Object.entries(schema.properties ?? {})) {
        if (propertyName === 'id') {
          for (const [validatorKey, value] of Object.entries(propertySchema)) {
            if (validatorKey === 'description' || validatorKey === 'title') {
              continue;
            }
            if (validatorKey === 'type') {
              if (value !== 'integer' && value !== 'number' && value !== 'string') {
                report(value, 'must be integer, number or string', [
                  ...prefix,
                  'properties',
                  propertyName,
                  validatorKey,
                ]);
              }
              continue;
            }
            report(value, 'does not support custom validators', [
              ...prefix,
              'properties',
              propertyName,
              validatorKey,
            ]);
          }
        } else if (propertyName === '$created' || propertyName === '$updated') {
          for (const [validatorKey, value] of Object.entries(propertySchema)) {
            if (validatorKey === 'description' || validatorKey === 'title') {
              continue;
            }
            if (validatorKey === 'type') {
              if (value !== 'string') {
                report(value, 'must be string', [
                  ...prefix,
                  'properties',
                  propertyName,
                  validatorKey,
                ]);
              }
              continue;
            }
            if (validatorKey === 'format') {
              if (value !== 'date-time') {
                report(value, 'must be date-time', [
                  ...prefix,
                  'properties',
                  propertyName,
                  validatorKey,
                ]);
              }
              continue;
            }
            report(value, 'does not support custom validators', [
              ...prefix,
              'properties',
              propertyName,
              validatorKey,
            ]);
          }
        } else if (propertyName.startsWith('$')) {
          report(propertySchema, 'may not start with $', [...prefix, 'properties', propertyName]);
        }
      }
    }

    if ('unique' in resource && resource.unique !== undefined) {
      const propertyNames = new Set(Object.keys(schema.properties ?? {}));
      const seenConstraints = new Set<string>();

      for (const [constraintId, constraint] of resource.unique.entries()) {
        const fields = ([] as string[]).concat(constraint);
        const normalizedConstraint = fields.toSorted().join('\0');

        if (seenConstraints.has(normalizedConstraint)) {
          report(constraint, 'duplicates another unique constraint', [
            ...resourcePrefix,
            'unique',
            constraintId,
          ]);
        }
        seenConstraints.add(normalizedConstraint);

        for (const [fieldId, field] of fields.entries()) {
          const path = Array.isArray(constraint)
            ? [...resourcePrefix, 'unique', constraintId, fieldId]
            : [...resourcePrefix, 'unique', constraintId];

          if (uniqueReservedKeywords.has(field)) {
            report(field, `unique field cannot be a reserved keyword: ${field}`, path);
          }

          if (!propertyNames.has(field)) {
            report(field, `unique field must be defined in properties: ${field}`, path);
          }

          if (
            propertyNames.has(field) &&
            !uniqueReservedKeywords.has(field) &&
            !inferResourceUniqueFieldType(schema.properties?.[field] as any)
          ) {
            report(
              field,
              `unique field must have type string, integer, number, boolean, or enum: ${field}`,
              path,
            );
          }
        }
      }
    }

    if (resource.expires && typeof resource.expires === 'object') {
      const { after, from } = resource.expires;
      if (!/\d/.test(after)) {
        report(after, 'must be a time string', [...resourcePrefix, 'expires', 'after']);
      }
      const { format, type } = (schema.properties?.[from] ?? {}) as Schema;
      if (type !== 'string' || (format !== 'date' && format !== 'date-time')) {
        report(from, 'must be a string property with format date or date-time', [
          ...resourcePrefix,
          'expires',
          'from',
        ]);
      }
    }
  }
}

function validateController(
  definition: AppDefinition,
  controllerImplementations: ProjectImplementations | undefined,
  report: Report,
): void {
  if (!definition.controller || !controllerImplementations) {
    return;
  }

  iterApp(definition, {
    onController(controller, path) {
      // TODO: Google what an early return/guard statement is. Never ever forget it.
      const actionParameters = new Set<string>();

      if (controller.actions) {
        if (controllerImplementations.actions) {
          for (const [key, action] of Object.entries(controller.actions)) {
            if (
              action.type in
              // TODO: What is this doing here? Hardcoded? Make a central place for FE-only actions,
              // like we have for server actions
              [
                'link',
                'link.back',
                'link.next',
                'dialog',
                'dialog.ok',
                'dialog.error',
                'flow.back',
                'flow.cancel',
                'flow.finish',
                'flow.next',
                'flow.to',
              ]
            ) {
              report(action, 'cannot be used in controllers', [...path, 'actions', key]);
            }

            if (controllerImplementations.actions.$any) {
              if (actionParameters.has(key)) {
                continue;
              }

              if (!has(controllerImplementations.actions, key)) {
                report(action, 'is unused', [...path, 'actions', key]);
              }
            } else if (!has(controllerImplementations.actions, key)) {
              report(action, 'is an unknown action for this controller', [...path, 'actions', key]);
            }
          }
        } else {
          report(controller.actions, 'is not allowed on this controller', [...path, 'actions']);
        }
      }

      if (!controller.events) {
        return;
      }

      if (controller.events.emit) {
        for (const [key, value] of Object.entries(controller.events.emit)) {
          if (
            !controllerImplementations.events?.emit?.$any &&
            !has(controllerImplementations.events?.emit, key)
          ) {
            report(value, 'is an unknown event emitter', [...path, 'events', 'emit', key]);
          }
        }
      }

      if (controller.events.listen) {
        for (const [key, value] of Object.entries(controller.events.listen)) {
          if (
            !controllerImplementations.events?.listen?.$any &&
            !has(controllerImplementations.events?.listen, key)
          ) {
            report(value, 'is an unknown event listener', [...path, 'events', 'listen', key]);
          }
        }
      }
    },
  });
}

function validateTemplateAreasAreRectangular(
  template: string[],
  report: Report,
  path: Prefix,
): void {
  const grid = template.map((row) => row.split(' '));

  function isAreaRectangular(areaName: string): boolean {
    const cells: { row: number; col: number }[] = [];

    for (const [row, rowCells] of grid.entries()) {
      for (const [col, cell] of rowCells.entries()) {
        if (cell === areaName) {
          cells.push({ row, col });
        }
      }
    }

    if (cells.length === 0) {
      return true;
    }

    let minRow = Infinity;
    let maxRow = -Infinity;
    let minCol = Infinity;
    let maxCol = -Infinity;
    for (const cell of cells) {
      minRow = Math.min(minRow, cell.row);
      maxRow = Math.max(maxRow, cell.row);
      minCol = Math.min(minCol, cell.col);
      maxCol = Math.max(maxCol, cell.col);
    }

    const expectedCount = (maxRow - minRow + 1) * (maxCol - minCol + 1);
    if (cells.length !== expectedCount) {
      return false;
    }

    for (let row = minRow; row <= maxRow; row += 1) {
      for (let col = minCol; col <= maxCol; col += 1) {
        if (grid[row][col] !== areaName) {
          return false;
        }
      }
    }

    return true;
  }

  const areas = new Set<string>();
  for (const row of grid) {
    for (const cell of row) {
      if (cell && cell !== '.') {
        areas.add(cell);
      }
    }
  }

  for (const area of areas) {
    if (!isAreaRectangular(area)) {
      report(template, `grid area '${area}' does not form a single contiguous rectangle`, path);
    }
  }
}

function validateResponsiveGridLayoutDefinition(
  layoutDefinition: ResponsiveGridLayoutDefinition | undefined,
  report: Report,
  path: Prefix,
): void {
  if (!layoutDefinition) {
    return;
  }
  for (const [deviceName, deviceDefinition] of Object.entries(layoutDefinition) as [
    string,
    DeviceGridLayoutDefinition,
  ][]) {
    if (!deviceDefinition?.layout?.template || !deviceDefinition?.layout?.columns) {
      continue;
    }
    const { layout } = deviceDefinition;
    if (layout.template.some((row) => row.split(' ').length !== layout.columns)) {
      report(layout.template, 'template needs to be the same length as number of columns', [
        ...path,
        deviceName,
        'layout',
        'template',
      ]);
    }

    validateTemplateAreasAreRectangular(layout.template, report, [
      ...path,
      deviceName,
      'layout',
      'template',
    ]);
  }
}

interface GridTemplateAreaRules {
  /**
   * The areas the template may name, in the order the runtime renders them.
   */
  areaOrder: readonly string[];

  /**
   * The areas every template has to name, and how to describe one the template misses.
   */
  required?: {
    areas: readonly string[];
    missingAreaMessage: (area: string) => string;
  };

  /**
   * Describe an area the template names that the runtime does not render.
   */
  unknownAreaMessage: (area: string) => string;

  /**
   * Describe the order the areas the template names have to appear in.
   */
  orderMessage: (expectedAreaOrder: string[]) => string;
}

/**
 * Check the areas of a single grid template against the order the runtime renders them in.
 *
 * Reading the template row by row and cell by cell, the first occurrence of each area has to come
 * in the order the runtime renders them, so that keyboard, screen reader, and visual order agree.
 *
 * @param template The template rows to check.
 * @param rules The areas the template may name and the messages to report with.
 * @param report The report function to use.
 * @param templatePath The path of the template within the app definition.
 */
function validateGridTemplateAreaOrder(
  template: string[],
  rules: GridTemplateAreaRules,
  report: Report,
  templatePath: Prefix,
): void {
  const allowedAreas = new Set(['.', ...rules.areaOrder]);
  const visualAreaOrder: string[] = [];
  const visualAreas = new Set<string>();

  for (const [rowIndex, row] of template.entries()) {
    for (const area of row.split(' ')) {
      if (!allowedAreas.has(area)) {
        report(row, rules.unknownAreaMessage(area), [...templatePath, rowIndex]);
      } else if (area !== '.' && !visualAreas.has(area)) {
        visualAreas.add(area);
        visualAreaOrder.push(area);
      }
    }
  }

  let hasMissingArea = false;
  if (rules.required) {
    for (const area of rules.required.areas) {
      if (!visualAreas.has(area)) {
        hasMissingArea = true;
        report(template, rules.required.missingAreaMessage(area), templatePath);
      }
    }
  }

  if (hasMissingArea) {
    return;
  }

  const expectedAreaOrder = rules.areaOrder.filter((area) => visualAreas.has(area));
  if (visualAreaOrder.some((area, index) => area !== expectedAreaOrder[index])) {
    report(template, rules.orderMessage(expectedAreaOrder), templatePath);
  }
}

function validateBuiltinPagesLayout(
  layout: BuiltinPagesLayoutDefinition | undefined,
  report: Report,
  path: Prefix,
): void {
  if (!layout) {
    return;
  }

  validateResponsiveGridLayoutDefinition(layout, report, path);

  for (const [deviceName, deviceDefinition] of Object.entries(layout) as [
    string,
    DeviceGridLayoutDefinition,
  ][]) {
    const deviceLayout = deviceDefinition?.layout;
    if (!deviceLayout?.template) {
      continue;
    }

    validateGridTemplateAreaOrder(
      deviceLayout.template,
      {
        areaOrder: builtinPagesGridAreaOrder,
        unknownAreaMessage: (area) => `unknown built-in page grid area '${area}'`,
        orderMessage: (expectedAreaOrder) =>
          `built-in page grid areas must follow the accessible order: ${expectedAreaOrder.join(', ')}`,
      },
      report,
      [...path, deviceName, 'layout', 'template'],
    );
  }

  // A device without a grid of its own inherits the one of the next smaller device, so the areas a
  // breakpoint renders are not the areas its own template names. Content renders in every state, so
  // every breakpoint needs a slot for it, and an opted in area needs one at every breakpoint too.
  const defaultLayout = getBuiltinPagesDefaultGridLayout(layout);
  const cascaded = getCascadedGridTemplateAreas(layout, defaultLayout);
  for (const area of defaultLayout.template) {
    const missing = gridDeviceOrder.filter((device) => !cascaded[device].has(area));
    if (missing.length) {
      report(
        layout,
        `the '${area}' grid area is missing from the grid rendered on ${missing.join(', ')}`,
        path,
      );
    }
  }
}

function validateBlockGridAreas(
  blocks: BlockDefinition[],
  layoutDefinition: PageLayoutDefinition | undefined,
  report: Report,
  path: Prefix,
): void {
  const templateAreas = getGridTemplateAreas(layoutDefinition);
  for (const [idx, block] of blocks.entries()) {
    if (layoutDefinition && block.gridArea && !templateAreas.has(block.gridArea)) {
      report(
        block.gridArea,
        `does not match any area defined in the layout template. Available areas: ${[...templateAreas].join(', ') || 'none'}`,
        [...path, idx, 'gridArea'],
      );
    }
  }
}

// A device inherits the template of the next smaller one, so an area defined only for a larger
// device leaves the element without a slot to sit in below that breakpoint.
function validateGridAreaCascade(
  layout: PageLayoutDefinition,
  area: string,
  report: Report,
  path: Prefix,
): void {
  const cascaded = getCascadedGridTemplateAreas(layout);
  const missing = gridDeviceOrder.filter((device) => !cascaded[device].has(area));
  if (missing.length) {
    report(
      layout,
      `the '${area}' grid area is missing from the grid rendered on ${missing.join(', ')}`,
      path,
    );
  }
}

function validateReservedGridAreas(
  layout: PageLayoutDefinition | undefined,
  report: Report,
  path: Prefix,
  breadcrumbsEnabled: boolean,
): void {
  const areas = getGridTemplateAreas(layout);
  if (!layout || !areas.size) {
    return;
  }

  if (areas.has(breadcrumbsGridArea)) {
    if (breadcrumbsEnabled) {
      validateGridAreaCascade(layout, breadcrumbsGridArea, report, path);
    } else {
      for (const [deviceName, deviceDefinition] of Object.entries(layout) as [
        string,
        DeviceGridLayoutDefinition,
      ][]) {
        const template = deviceDefinition?.layout?.template;
        if (template?.some((row) => row.split(' ').includes(breadcrumbsGridArea))) {
          report(
            template,
            `the '${breadcrumbsGridArea}' grid area requires layout.breadcrumbs to be enabled`,
            [...path, deviceName, 'layout', 'template'],
          );
        }
      }
    }
  }

  // The banner and the bottom navigation render nothing when the app has none, so naming their
  // area only has to give every device a slot for it.
  for (const area of [resendBannerGridArea, bottomNavigationGridArea]) {
    if (areas.has(area)) {
      validateGridAreaCascade(layout, area, report, path);
    }
  }
}

function validateConsistentGridAreas(
  subPages: [SubPageDefinition, Prefix][],
  report: Report,
): void {
  // A reserved area belongs to the page, so it may not appear on one sub page and be missing from
  // the next. Defining the area consistently also lets the app runtime tell from the page definition
  // alone whether a page renders the element from its grid or in its default position.
  for (const area of [breadcrumbsGridArea, resendBannerGridArea, bottomNavigationGridArea]) {
    const declaresArea = ([subPage]: [SubPageDefinition, Prefix]): boolean =>
      getGridTemplateAreas(subPage.layout).has(area);
    const declaring = subPages.filter(declaresArea);
    if (!declaring.length || declaring.length === subPages.length) {
      continue;
    }
    for (const entry of subPages) {
      if (!declaresArea(entry)) {
        report(
          entry[0],
          `the '${area}' grid area must be defined by every sub page of this page or by none`,
          entry[1],
        );
      }
    }
  }
}

function validateSubPageLayout(
  layout: PageLayoutDefinition | undefined,
  blocks: BlockDefinition[],
  report: Report,
  path: Prefix,
  breadcrumbsEnabled: boolean,
): void {
  validateResponsiveGridLayoutDefinition(layout, report, path);
  validateReservedGridAreas(layout, report, path, breadcrumbsEnabled);
  if (blocks) {
    validateBlockGridAreas(blocks, layout, report, [...path, 'blocks']);
  }
}

function validateGridLayout(definition: AppDefinition, report: Report): void {
  const breakpoints = definition.layout?.breakpoints;
  if (
    breakpoints?.tablet != null &&
    breakpoints?.desktop != null &&
    breakpoints.tablet >= breakpoints.desktop
  ) {
    report(breakpoints, 'tablet breakpoint must be smaller than the desktop breakpoint', [
      'layout',
      'breakpoints',
    ]);
  }

  const navbarLayout = definition.layout?.navbar;
  validateResponsiveGridLayoutDefinition(navbarLayout, report, ['layout', 'navbar']);

  if (navbarLayout) {
    if (definition.layout?.navigation !== 'top') {
      report(navbarLayout, 'only applies when navigation is set to top', ['layout', 'navbar']);
    }
    if (definition.layout?.stackedHeader) {
      report(navbarLayout, 'cannot be combined with stackedHeader', ['layout', 'navbar']);
    }

    const navbarAreaOrder = ['logo', 'name', 'navigation', 'controls'];
    const requiredAreas =
      definition.layout?.logo?.position === 'navbar' ? navbarAreaOrder : navbarAreaOrder.slice(1);

    for (const [deviceName, deviceDefinition] of Object.entries(navbarLayout)) {
      if (!deviceDefinition?.layout?.template) {
        continue;
      }

      validateGridTemplateAreaOrder(
        deviceDefinition.layout.template,
        {
          areaOrder: navbarAreaOrder,
          required: {
            areas: requiredAreas,
            missingAreaMessage: (area) => `navbar grid is missing required area '${area}'`,
          },
          unknownAreaMessage: (area) => `unknown navbar grid area '${area}'`,
          orderMessage: (expectedAreaOrder) =>
            `navbar grid areas must follow the accessible order: ${expectedAreaOrder.join(', ')}`,
        },
        report,
        ['layout', 'navbar', deviceName, 'layout', 'template'],
      );
    }
  }

  validateBuiltinPagesLayout(definition.layout?.builtinPages, report, ['layout', 'builtinPages']);

  const breadcrumbsEnabled = definition.layout?.breadcrumbs === true;

  iterApp(definition, {
    onPage(page, path) {
      // Basic page
      if (page.type === 'page' || page.type === undefined) {
        const basicPage = page as BasicPageDefinition;
        validateSubPageLayout(basicPage.layout, basicPage.blocks, report, path, breadcrumbsEnabled);
        return;
      }

      // Tabs page
      if (page.type === 'tabs') {
        const tabsPage = page as TabsPageDefinition;
        const tabs: [SubPageDefinition, Prefix][] = tabsPage.tabs
          ? tabsPage.tabs.map((tab, tabId) => [tab, [...path, 'tabs', tabId]])
          : tabsPage.definition?.foreach
            ? [[tabsPage.definition.foreach, [...path, 'definition', 'foreach']]]
            : [];
        for (const [tab, tabPath] of tabs) {
          validateSubPageLayout(tab.layout, tab.blocks, report, tabPath, breadcrumbsEnabled);
        }
        validateConsistentGridAreas(tabs, report);
        return;
      }

      // Flow page
      if (page.type === 'flow') {
        const flowPage = page as FlowPageDefinition;
        const steps: [SubPageDefinition, Prefix][] = (flowPage.steps ?? []).map((step, stepId) => [
          step,
          [...path, 'steps', stepId],
        ]);
        for (const [step, stepPath] of steps) {
          validateSubPageLayout(step.layout, step.blocks, report, stepPath, breadcrumbsEnabled);
        }
        validateConsistentGridAreas(steps, report);
        return;
      }

      // Loop page
      if (page.type === 'loop') {
        const loopPage = page as LoopPageDefinition;
        const subPages: [SubPageDefinition, Prefix][] = (
          [
            [loopPage.start, 'start'],
            [loopPage.foreach, 'foreach'],
            [loopPage.end, 'end'],
          ] as const
        ).flatMap(([subPage, key]) =>
          subPage ? [[subPage, [...path, key]] as [SubPageDefinition, Prefix]] : [],
        );
        for (const [subPage, subPagePath] of subPages) {
          validateSubPageLayout(
            subPage.layout,
            subPage.blocks,
            report,
            subPagePath,
            breadcrumbsEnabled,
          );
        }
        validateConsistentGridAreas(subPages, report);
      }
    },
  });
}

function validateBlocks(
  definition: AppDefinition,
  blockVersions: Map<string, Map<string, BlockManifest>>,
  report: Report,
): void {
  iterApp(definition, {
    onBlock(block, path) {
      const type = normalizeBlockName(block.type);
      const versions = blockVersions.get(type);
      if (!versions) {
        report(block.type, 'is not a known block type', [...path, 'type']);
        return;
      }
      const version = versions.get(block.version);
      if (!version) {
        report(block.version, 'is not a known version for this block type', [...path, 'version']);
        return;
      }

      const validateBlockParams = (): { actionsReferenced: Set<string> } => {
        if (!version.parameters) {
          if (block.parameters) {
            report(block.parameters, 'is not allowed on this block type', [...path, 'parameters']);
          }
          return { actionsReferenced: new Set() };
        }
        const paramValidator = new BlockParamInstanceValidator({
          actions: Object.keys(block.actions ?? {}),
          emitters: Object.keys(block.events?.emit ?? {}),
          listeners: Object.keys(block.events?.listen ?? {}),
        });
        const [result, actionsReferenced] = paramValidator.validateParametersInstance(
          block.parameters ?? {},
          version.parameters,
        );
        if ('parameters' in block) {
          for (const error of result.errors) {
            report(error.instance, error.message, [...path, 'parameters', ...error.path]);
          }
        } else if (!result.valid) {
          report(block, 'requires property "parameters"', path);
        }
        return { actionsReferenced };
      };

      const validateBlockActions = (actionsReferenced: Set<string>): void => {
        if (!block.actions) {
          return;
        }
        if (!version.actions) {
          report(block.actions, 'is not allowed on this block', [...path, 'actions']);
          return;
        }
        for (const [key, action] of Object.entries(block.actions)) {
          if (!version.actions.$any) {
            if (!has(version.actions, key)) {
              report(action, 'is an unknown action for this block', [...path, 'actions', key]);
            }
            continue;
          }
          if (actionsReferenced.has(key)) {
            continue;
          }
          if (!has(version.actions, key) && !version.wildcardActions) {
            report(action, 'is unused', [...path, 'actions', key]);
          }
        }
      };

      const { actionsReferenced } = validateBlockParams();
      validateBlockActions(actionsReferenced);

      if (!block.events) {
        return;
      }
      if (block.events.emit) {
        for (const [key, value] of Object.entries(block.events.emit)) {
          if (!version.events?.emit?.$any && !has(version.events?.emit, key)) {
            report(value, 'is an unknown event emitter', [...path, 'events', 'emit', key]);
          }
        }
      }
      if (block.events.listen) {
        for (const [key, value] of Object.entries(block.events.listen)) {
          if (!version.events?.listen?.$any && !has(version.events?.listen, key)) {
            report(value, 'is an unknown event listener', [...path, 'events', 'listen', key]);
          }
        }
      }
    },
  });
}

// XXX: very repetitive code
function validatePermissions(
  appDefinition: AppDefinition,
  permissions: CustomAppPermission[],
  inheritedPermissions: CustomAppPermission[],
  possiblePermissions: CustomAppPermission[],
  report: Report,
  path: Prefix,
): void {
  const checked: CustomAppPermission[] = [];
  for (const [index, permission] of permissions.entries()) {
    if (checked.includes(permission)) {
      report(appDefinition, 'duplicate permission declaration', [...path, 'permissions', index]);
      return;
    }

    if (!possiblePermissions.includes(permission)) {
      if (
        resourcePermissionPattern.test(permission) ||
        ownResourcePermissionPattern.test(permission)
      ) {
        const [, resourceName] = permission.split(':');

        if (resourceName && resourceName !== 'all' && !appDefinition.resources?.[resourceName]) {
          report(
            appDefinition,
            `resource ${resourceName} does not exist in the app's resources definition`,
            [...path, 'permissions', index],
          );
          return;
        }
      }

      if (resourceViewPermissionPattern.test(permission)) {
        const [, resourceName, , resourceView] = permission.split(':');

        if (resourceName === 'all') {
          for (const [rName, resourceDefinition] of Object.entries(appDefinition.resources ?? {})) {
            if (!resourceDefinition.views?.[resourceView]) {
              report(
                appDefinition,
                `resource ${rName} is missing a definition for the ${resourceView} view`,
                [...path, 'permissions', index],
              );
              return;
            }
          }
        } else {
          if (!appDefinition.resources?.[resourceName]?.views?.[resourceView]) {
            report(
              appDefinition,
              `resource ${resourceName} is missing a definition for the ${resourceView} view`,
              [...path, 'permissions', index],
            );
            return;
          }
        }
      }

      if (webhookPermissionPattern.test(permission)) {
        const [, webhookName] = permission.split(':');

        if (webhookName !== 'all' && !appDefinition.webhooks?.[webhookName]) {
          report(
            appDefinition,
            `webhook ${webhookName} does not exist in the app's webhooks definition`,
            [...path, 'permissions', index],
          );
          return;
        }
      }

      report(appDefinition, 'invalid permission', [...path, 'permissions', index]);
      return;
    }

    if (inheritedPermissions.includes(permission)) {
      report(appDefinition, 'permission is already inherited from another role', [
        ...path,
        'permissions',
        index,
      ]);
      return;
    }

    const otherPermissions = permissions.filter((p) => p !== permission);

    // XXX: very duplicated code below, not readable, not in english/human/functional terms.

    if (resourcePermissionPattern.test(permission)) {
      const [, , resourceAction] = permission.split(':');

      if (
        otherPermissions.some((p) => {
          if (allResourcePermissionPattern.test(p)) {
            const [, , otherResourceAction] = p.split(':');
            return otherResourceAction === resourceAction;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} resource action with scope all is already declared`,
          [...path, 'permissions', index],
        );
        return;
      }

      if (
        inheritedPermissions.some((p) => {
          if (allResourcePermissionPattern.test(p)) {
            const [, , otherResourceAction] = p.split(':');
            return otherResourceAction === resourceAction;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} resource action with scope all is already inherited from another role`,
          [...path, 'permissions', index],
        );
        return;
      }
    }

    if (ownResourcePermissionPattern.test(permission)) {
      const [, resourceName, , resourceAction] = permission.split(':');

      if (
        otherPermissions.some((p) => {
          if (resourcePermissionPattern.test(p)) {
            const [, otherResourceName, otherResourceAction] = p.split(':');
            return (
              resourceName !== 'all' &&
              otherResourceName === resourceName &&
              otherResourceAction === resourceAction
            );
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} resource action on resource ${resourceName} is already declared`,
          [...path, 'permissions', index],
        );
        return;
      }

      if (
        otherPermissions.some((p) => {
          if (allOwnResourcePermissionPattern.test(p)) {
            const [, , , otherResourceAction] = p.split(':');
            return otherResourceAction === resourceAction;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. An own permission for the ${resourceAction} resource action with scope all is already declared`,
          [...path, 'permissions', index],
        );
        return;
      }

      if (
        otherPermissions.some((p) => {
          if (allResourcePermissionPattern.test(p)) {
            const [, , otherResourceAction] = p.split(':');
            return otherResourceAction === resourceAction;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} resource action with scope all is already declared`,
          [...path, 'permissions', index],
        );
        return;
      }

      if (
        inheritedPermissions.some((p) => {
          if (resourcePermissionPattern.test(p)) {
            const [, otherResourceName, otherResourceAction] = p.split(':');
            return (
              resourceName !== 'all' &&
              otherResourceName === resourceName &&
              otherResourceAction === resourceAction
            );
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} resource action on resource ${resourceName} is already inherited from another role`,
          [...path, 'permissions', index],
        );
        return;
      }

      if (
        inheritedPermissions.some((p) => {
          if (allOwnResourcePermissionPattern.test(p)) {
            const [, , , otherResourceAction] = p.split(':');
            return otherResourceAction === resourceAction;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. An own permission for the ${resourceAction} resource action with scope all is already inherited from another role`,
          [...path, 'permissions', index],
        );
        return;
      }

      if (
        inheritedPermissions.some((p) => {
          if (allResourcePermissionPattern.test(p)) {
            const [, , otherResourceAction] = p.split(':');
            return otherResourceAction === resourceAction;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} resource action with scope all is already inherited from another role`,
          [...path, 'permissions', index],
        );
        return;
      }
    }

    if (resourceViewPermissionPattern.test(permission)) {
      const [, resourceName, resourceAction, resourceView] = permission.split(':');

      // $resource:type:query:public, $resource:type:query:private
      if (
        otherPermissions.some((p) => {
          if (resourceViewPermissionPattern.test(p)) {
            const [, otherResourceName, otherResourceAction] = p.split(':');
            return (
              otherResourceName !== 'all' &&
              otherResourceName === resourceName &&
              otherResourceAction === resourceAction
            );
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `a view permission for the ${resourceAction} action on resource ${resourceName} is already declared`,
          [...path, 'permissions', index],
        );
        return;
      }

      // $resource:type:query:public, $resource:all:query:private
      if (
        otherPermissions.some((p) => {
          if (allResourceViewPermissionPattern.test(p)) {
            const [, , otherResourceAction, otherResourceView] = p.split(':');
            return otherResourceAction === resourceAction && otherResourceView !== resourceView;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `a view permission for the ${resourceAction} action with scope all is already declared`,
          [...path, 'permissions', index],
        );
        return;
      }

      // $resource:type:query:public, $resource:type:query
      if (
        otherPermissions.some((p) => {
          if (resourcePermissionPattern.test(p)) {
            const [, otherResourceName, otherResourceAction] = p.split(':');
            return otherResourceName === resourceName && otherResourceAction === resourceAction;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} action on resource ${resourceName} without a specific view is already declared`,
          [...path, 'permissions', index],
        );
        return;
      }

      // $resource:type:query:public, $resource:all:query
      if (
        otherPermissions.some((p) => {
          if (resourcePermissionPattern.test(p)) {
            const [, otherResourceName, otherResourceAction] = p.split(':');
            return otherResourceName === 'all' && otherResourceAction === resourceAction;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} resource action with scope all without a specific view is already declared`,
          [...path, 'permissions', index],
        );
        return;
      }

      // $resource:type:query:public, $resource:all:query:public
      if (
        otherPermissions.some((p) => {
          if (allResourceViewPermissionPattern.test(p)) {
            const [, otherResourceName, otherResourceAction, otherResourceView] = p.split(':');
            return (
              otherResourceName === 'all' &&
              otherResourceAction === resourceAction &&
              otherResourceView === resourceView
            );
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} resource action with scope all for this view is already declared`,
          [...path, 'permissions', index],
        );
        return;
      }

      // $resource:type:query:private
      // $resource:type:query:public
      if (
        inheritedPermissions.some((p) => {
          if (resourceViewPermissionPattern.test(p)) {
            const [, otherResourceName, otherResourceAction] = p.split(':');
            return (
              otherResourceName !== 'all' &&
              otherResourceName === resourceName &&
              otherResourceAction === resourceAction
            );
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `a view permission for the ${resourceAction} action on resource ${resourceName} is already inherited from another role`,
          [...path, 'permissions', index],
        );
        return;
      }

      // $resource:all:query:private
      // $resource:type:query:public
      if (
        inheritedPermissions.some((p) => {
          if (allResourceViewPermissionPattern.test(p)) {
            const [, , otherResourceAction, otherResourceView] = p.split(':');
            return otherResourceAction === resourceAction && otherResourceView !== resourceView;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `a view permission for the ${resourceAction} action with scope all is already inherited from another role`,
          [...path, 'permissions', index],
        );
        return;
      }

      // $resource:type:query
      // $resource:type:query:public
      if (
        inheritedPermissions.some((p) => {
          if (resourcePermissionPattern.test(p)) {
            const [, otherResourceName, otherResourceAction] = p.split(':');
            return otherResourceName === resourceName && otherResourceAction === resourceAction;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} action on resource ${resourceName} without a specific view is already inherited from another role`,
          [...path, 'permissions', index],
        );
        return;
      }

      // $resource:all:query
      // $resource:type:query:public
      if (
        inheritedPermissions.some((p) => {
          if (allResourcePermissionPattern.test(p)) {
            const [, , otherResourceAction] = p.split(':');
            return otherResourceAction === resourceAction;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} resource action with scope all without a specific view is already inherited from another role`,
          [...path, 'permissions', index],
        );
        return;
      }

      // $resource:all:query:public
      // $resource:type:query:public
      if (
        inheritedPermissions.some((p) => {
          if (allResourceViewPermissionPattern.test(p)) {
            const [, , otherResourceAction, otherResourceView] = p.split(':');
            return otherResourceAction === resourceAction && otherResourceView === resourceView;
          }
          return false;
        })
      ) {
        report(
          appDefinition,
          `redundant permission. A permission for the ${resourceAction} resource action with scope all for this view is already inherited from another role`,
          [...path, 'permissions', index],
        );
        return;
      }
    }

    checked.push(permission);
  }
}

function checkCyclicRoleInheritance(
  roles: Record<string, RoleDefinition>,
  name: string,
  report: Report,
): void {
  let lastChecked: string | undefined;
  const stack: string[] = [];

  const checkRoleRecursively = (role: string): boolean => {
    lastChecked = role;
    if (stack.includes(role)) {
      return true;
    }
    stack.push(role);
    return Boolean(roles[role]?.inherits?.some(checkRoleRecursively));
  };

  const duplicate = checkRoleRecursively(name);
  if (duplicate && lastChecked === name) {
    report(roles[name], 'cyclically inherits itself', ['security', 'roles', name]);
  }
}

/**
 * Validate security related definitions within the app definition.
 *
 * @param definition The definition of the app
 * @param report A function used to report a value.
 */
function validateSecurity(definition: AppDefinition, report: Report): void {
  const { notifications, security } = definition;
  const predefinedRoles = Object.keys(PredefinedAppRole);

  const checkRoleExists = (name: string, path: Prefix, roles = predefinedRoles): boolean => {
    if (!has(security?.roles, name) && !roles.includes(name)) {
      report(name, 'does not exist in this app’s roles', path);
      return false;
    }
    return true;
  };

  const checkRoles = (object: { roles?: string[] }, path: Prefix): void => {
    if (!object?.roles) {
      return;
    }
    for (const [index, role] of object.roles.entries()) {
      checkRoleExists(role, [...path, 'roles', index], ['$guest', ...predefinedRoles]);
    }
  };

  const notificationRoles =
    notifications && typeof notifications === 'object' ? notifications.roles : undefined;

  if (!security) {
    if (notifications === 'login' || notificationRoles) {
      report(notifications, 'only works if security is defined', ['notifications']);
    }
    return;
  }

  if ((!security.default || !security.roles) && !security.guest && !security.cron) {
    report(
      definition,
      'invalid security definition. Must define either guest or cron or roles and default',
      ['security'],
    );
    return;
  }

  if (security.guest) {
    if (security.guest.inherits && security.guest.inherits.length && !security.roles) {
      report(definition, 'guest can not inherit roles if the roles property is not defined', [
        'security',
        'guest',
        'inherits',
      ]);
      return;
    }

    const inheritedPermissions = getAppRolePermissions(security, security.guest.inherits || []);

    const possibleGuestPermissions = getAppPossibleGuestPermissions(definition);

    if (inheritedPermissions.some((ip) => !possibleGuestPermissions.includes(ip))) {
      report(
        definition,
        'invalid security definition. Guest cannot inherit roles that contain own resource permissions',
        ['security', 'guest', 'inherits'],
      );
      return;
    }

    if (security.guest.permissions) {
      validatePermissions(
        definition,
        security.guest.permissions,
        inheritedPermissions,
        possibleGuestPermissions,
        report,
        ['security', 'guest'],
      );
    }
  } else if (security.cron) {
    if (!definition.cron) {
      report(definition, 'can not define cron definition without a cron job', ['security', 'cron']);
      return;
    }
    if (security.cron.inherits && security.cron.inherits.length && !security.roles) {
      report(definition, 'cron can not inherit roles if the roles property is not defined', [
        'security',
        'cron',
        'inherits',
      ]);
      return;
    }

    const inheritedPermissions = getAppRolePermissions(security, security.cron.inherits || []);

    const possibleCronPermissions = getAppPossibleGuestPermissions(definition);

    if (inheritedPermissions.some((ip) => !possibleCronPermissions.includes(ip))) {
      report(
        definition,
        'invalid security definition. Guest cannot inherit roles that contain own resource permissions',
        ['security', 'cron', 'inherits'],
      );
      return;
    }

    if (security.cron.permissions) {
      validatePermissions(
        definition,
        security.cron.permissions,
        inheritedPermissions,
        possibleCronPermissions,
        report,
        ['security', 'cron'],
      );
    }
  } else {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore 18048 variable is possibly undefined (strictNullChecks)
    checkRoleExists(security.default.role, ['security', 'default', 'role']);
  }

  if (security.roles) {
    const possibleAppPermissions = getAppPossiblePermissions(definition);

    for (const [name, role] of Object.entries(security.roles)) {
      if ([...predefinedRoles, 'cron'].includes(name)) {
        report(definition, `not allowed to overwrite role ${name}`, ['security', 'roles', name]);
      }

      const inheritedPermissions: CustomAppPermission[] = [];

      if (role?.inherits) {
        let found = false;
        for (const [index, inherited] of (role.inherits || []).entries()) {
          found ||= checkRoleExists(inherited, ['security', 'roles', name, 'inherits', index]);
        }

        if (found) {
          checkCyclicRoleInheritance(security.roles, name, report);
        }

        const inheritedRoles = getAppInheritedRoles(security, [name]).filter((r) => r !== name);

        for (const inheritedRole of inheritedRoles) {
          const roleDefinition = security.roles[inheritedRole];

          if (roleDefinition) {
            const rolePermissions = roleDefinition.permissions;
            if (rolePermissions) {
              inheritedPermissions.push(...rolePermissions);
            }
          } else {
            const predefinedRolePermissions =
              predefinedAppRolePermissions[inheritedRole as PredefinedAppRole];
            if (predefinedRolePermissions) {
              inheritedPermissions.push(...predefinedRolePermissions);
            }
          }
        }
      }

      if (role.permissions) {
        validatePermissions(
          definition,
          role.permissions,
          inheritedPermissions,
          possibleAppPermissions,
          report,
          ['security', 'roles', name],
        );
      }
    }
  }

  iterApp(definition, { onBlock: checkRoles, onPage: checkRoles });

  if (definition.pages) {
    iterPageParents(definition.pages, (entry, path) => {
      if (typeof entry !== 'string') {
        checkRoles(entry, path);
      }
    });
  }

  if (notificationRoles) {
    for (const role of Object.keys(notificationRoles)) {
      checkRoleExists(role, ['notifications', 'roles', role]);
    }
  }

  const { hideGroupDropdown } = definition.layout ?? {};
  if (Array.isArray(hideGroupDropdown)) {
    for (const [index, role] of hideGroupDropdown.entries()) {
      checkRoleExists(role, ['layout', 'hideGroupDropdown', index]);
    }
  }
}

/**
 * Validates the hooks in resource definition to ensure its properties are valid.
 *
 * @param definition The definition of the app
 * @param report A function used to report a value.
 */
function validateHooks(definition: AppDefinition, report: Report): void {
  if (!definition.resources) {
    return;
  }
  const actionTypes = ['create', 'update', 'delete'] as const;
  for (const [resourceKey, resource] of Object.entries(definition.resources)) {
    for (const actionType of actionTypes) {
      if (!has(resource, actionType)) {
        continue;
      }
      const tos = resource[actionType]?.hooks?.notification?.to;
      if (tos) {
        for (const [index, to] of tos.entries()) {
          if (to !== '$author' && !has(definition.security?.roles, to)) {
            report(to, 'is an unknown role', [
              'resources',
              resourceKey,
              actionType,
              'hooks',
              'notifications',
              'to',
              index,
            ]);
          }
        }
      }
    }
  }
}

function validateResourceReferences(definition: AppDefinition, report: Report): void {
  if (!definition.resources) {
    return;
  }
  for (const [resourceType, resource] of Object.entries(definition.resources)) {
    if (!resource.references) {
      continue;
    }
    for (const [field, reference] of Object.entries(resource.references)) {
      if (!has(definition.resources, reference.resource)) {
        report(reference.resource, 'is not an existing resource', [
          'resources',
          resourceType,
          'references',
          field,
          'resource',
        ]);
        continue;
      }

      if (!has(resource.schema.properties, field)) {
        report(field, 'does not exist on this resource', [
          'resources',
          resourceType,
          'references',
          field,
        ]);
      }
    }
  }
}

const offlineResourceActions = new Set([
  'resource.count',
  'resource.create',
  'resource.delete',
  'resource.get',
  'resource.patch',
  'resource.query',
  'resource.update',
]);

const offlineResourceCalls = new Set([
  'count',
  'create',
  'delete',
  'get',
  'patch',
  'query',
  'update',
]);

/**
 * Report the properties of a schema that hold an asset.
 *
 * @param schema The schema to check.
 * @param path The path of the schema in the app definition.
 * @param report The function to report an asset with.
 */
function validateNoAssets(schema: unknown, path: Prefix, report: Report): void {
  if (typeof schema !== 'object' || schema == null) {
    return;
  }
  const node = schema as Schema;
  if (node.format === 'binary') {
    report(node.format, 'is not supported for an offline resource', [...path, 'format']);
  }
  for (const key of ['properties', 'definitions', 'anyOf', 'oneOf'] as const) {
    for (const [name, child] of Object.entries(node[key] ?? {})) {
      validateNoAssets(child, [...path, key, name], report);
    }
  }
  for (const key of ['items', 'additionalProperties', 'not'] as const) {
    validateNoAssets(node[key], [...path, key], report);
  }
}

function validateOfflineResources(
  { members, resources, security }: AppDefinition,
  report: Report,
): void {
  for (const [name, resource] of Object.entries(resources ?? {})) {
    const path = ['resources', name];
    for (const [field, reference] of Object.entries(resource.references ?? {})) {
      if (resources?.[reference.resource]?.offline) {
        report(reference.resource, 'is an offline resource, which can’t be referenced', [
          ...path,
          'references',
          field,
          'resource',
        ]);
      }
    }

    if (!resource.offline) {
      continue;
    }
    if (security) {
      report(resource.offline, 'is not supported in an app with a security definition', [
        ...path,
        'offline',
      ]);
    }
    for (const [key, value] of Object.entries(resource)) {
      if (offlineResourceCalls.has(key)) {
        for (const option of Object.keys(value ?? {})) {
          if (option !== 'query') {
            report(value[option], 'is not supported for an offline resource', [
              ...path,
              key,
              option,
            ]);
          }
        }
      } else if (key !== 'offline' && key !== 'schema' && value) {
        report(value, 'is not supported for an offline resource', [...path, key]);
      }
    }
    validateNoAssets(resource.schema, [...path, 'schema'], report);
  }

  for (const [name, { reference }] of Object.entries(members?.properties ?? {})) {
    if (reference && resources?.[reference.resource]?.offline) {
      report(reference.resource, 'is an offline resource, which can’t be referenced', [
        'members',
        'properties',
        name,
        'reference',
        'resource',
      ]);
    }
  }
}

function validateIcons({ icons }: AppDefinition, report: Report): void {
  if (!icons) {
    return;
  }
  // Each overridden icon name, mapped to the key of the entry listing it.
  const overridden = new Map<string, string>();
  for (const [key, entry] of Object.entries(icons)) {
    if (!isValidIconName(key)) {
      report(key, 'is not a valid icon key; use lower case letters, digits, and single hyphens', [
        'icons',
        key,
      ]);
    }
    // The schema reports entries and override lists of the wrong shape.
    if (!Array.isArray(entry?.overrides)) {
      continue;
    }
    for (const [index, name] of entry.overrides.entries()) {
      if (typeof name !== 'string') {
        continue;
      }
      const earlier = overridden.get(name);
      if (earlier === undefined) {
        overridden.set(name, key);
      } else if (earlier !== key) {
        report(name, `is already overridden by icons.${earlier}`, [
          'icons',
          key,
          'overrides',
          index,
        ]);
      }
    }
  }
}

/**
 * Collect the string values of an instance which its schema marks with the given format.
 *
 * Schema references, nested objects, arrays, and composition keywords are followed.
 *
 * @param instance The value to inspect.
 * @param schema The schema describing the value.
 * @param root The root schema, used to resolve local `$ref`s to its definitions.
 * @param format The format to look for.
 * @param path The path of the instance, used for reporting.
 * @param found The collected values, keyed by their JSON path.
 */
function collectFormattedStrings(
  instance: unknown,
  schema: Schema | undefined,
  root: Schema,
  format: string,
  path: Prefix,
  found: Map<string, [Prefix, string]>,
): void {
  if (!schema || typeof schema !== 'object') {
    return;
  }
  if (schema.$ref) {
    const match = /^#\/definitions\/(.+)$/.exec(schema.$ref);
    if (match) {
      collectFormattedStrings(
        instance,
        root.definitions?.[decodeURIComponent(match[1])],
        root,
        format,
        path,
        found,
      );
    }
    return;
  }
  if (typeof instance === 'string') {
    if (schema.format === format) {
      found.set(JSON.stringify(path), [path, instance]);
    }
  } else if (Array.isArray(instance)) {
    for (const [index, item] of instance.entries()) {
      const itemSchema = Array.isArray(schema.items)
        ? (schema.items[index] ??
          (typeof schema.additionalItems === 'object' ? schema.additionalItems : undefined))
        : schema.items;
      collectFormattedStrings(item, itemSchema, root, format, [...path, index], found);
    }
  } else if (typeof instance === 'object' && instance) {
    for (const [key, value] of Object.entries(instance)) {
      const propertySchema = has(schema.properties, key)
        ? schema.properties![key]
        : (Object.entries(schema.patternProperties ?? {}).find(([pattern]) =>
            new RegExp(pattern).test(key),
          )?.[1] ??
          (typeof schema.additionalProperties === 'object'
            ? schema.additionalProperties
            : undefined));
      collectFormattedStrings(value, propertySchema, root, format, [...path, key], found);
    }
  }
  for (const branches of [schema.anyOf, schema.oneOf, schema.allOf]) {
    for (const branch of branches ?? []) {
      collectFormattedStrings(instance, branch, root, format, path, found);
    }
  }
}

function validateIconReferences(
  definition: AppDefinition,
  blockVersions: Map<string, Map<string, BlockManifest>>,
  report: Report,
): void {
  const check = (reference: string, path: Prefix): void => {
    // Syntax errors are reported by the schema validation and invalid registry entries by
    // validateIcons; only check registry membership here.
    const parsed = parseIconReference(reference);
    if (parsed.type === 'custom' && !has(definition.icons, parsed.key)) {
      report(reference, `references the unknown icon key “${parsed.key}”`, path);
    }
  };

  iterApp(definition, {
    onPage(page, path) {
      if (typeof page.icon === 'string') {
        check(page.icon, [...path, 'icon']);
      }
    },
    onBlock(block, path) {
      const version = blockVersions.get(normalizeBlockName(block.type))?.get(block.version);
      if (!version?.parameters || !block.parameters) {
        return;
      }
      const found = new Map<string, [Prefix, string]>();
      collectFormattedStrings(
        block.parameters,
        version.parameters,
        version.parameters,
        'icon',
        [...path, 'parameters'],
        found,
      );
      for (const [iconPath, reference] of found.values()) {
        check(reference, iconPath);
      }
    },
  });
}

function validateLanguage({ defaultLanguage }: AppDefinition, report: Report): void {
  if (defaultLanguage != null && !languageTags.check(defaultLanguage)) {
    report(defaultLanguage, 'is not a valid language code', ['defaultLanguage']);
  }
}

function validateDefaultPage({ defaultPage, pages }: AppDefinition, report: Report): void {
  const page = findPageByName(pages, defaultPage);
  if (!page) {
    report(defaultPage, 'does not refer to an existing page', ['defaultPage']);
    return;
  }

  if (page.parameters) {
    report(defaultPage, 'may not specify parameters', ['defaultPage']);
  }
}

function validateNotFoundPage({ notFoundPage, pages }: AppDefinition, report: Report): void {
  if (typeof notFoundPage !== 'string') {
    return;
  }

  const page = findPageByName(pages, notFoundPage);
  if (!page) {
    report(notFoundPage, 'does not refer to an existing page', ['notFoundPage']);
    return;
  }

  if (!pages.includes(page)) {
    report(notFoundPage, 'may not be inside a container page', ['notFoundPage']);
  }

  if (page.parameters) {
    report(notFoundPage, 'may not specify parameters', ['notFoundPage']);
  }

  if (page.type === 'container' || page.type === 'tabs') {
    report(notFoundPage, `may not be a ${page.type} page`, ['notFoundPage']);
  }
}

function validateCronJobs({ cron }: AppDefinition, report: Report): void {
  if (!cron) {
    return;
  }
  for (const [id, job] of Object.entries(cron)) {
    if (typeof job?.schedule !== 'string') {
      continue;
    }
    try {
      CronExpressionParser.parse(job.schedule);
    } catch {
      report(job.schedule, 'contains an invalid expression', ['cron', id, 'schedule']);
    }
  }
}

// TODO: horrible nesting
function validateActions(definition: AppDefinition, report: Report): void {
  const urlRegex = new RegExp(`^${partialNormalized.source}:`);

  const validateUnsupportedServerOptimisticResourceWrite = (
    action: ActionDefinition,
    path: Prefix,
  ): boolean => {
    if (
      (path[0] === 'cron' || path[0] === 'webhooks') &&
      (action.type === 'resource.update' || action.type === 'resource.patch') &&
      'optimistic' in action
    ) {
      report(action.type, 'optimistic resource writes are not supported for server-side actions', [
        ...path,
        'optimistic',
      ]);
      return true;
    }

    return false;
  };

  iterApp(definition, {
    onAction(action, path) {
      // XXX: could we validate server-side actions differently
      if (path[0] === 'cron' && !serverActions.has(action.type as ServerActionName)) {
        report(action.type, 'action type is not supported for cron jobs', [...path, 'type']);
        return;
      }

      if (path[0] === 'webhooks' && !serverActions.has(action.type as ServerActionName)) {
        report(action.type, 'action type is not supported for webhooks', [...path, 'type']);
        return;
      }

      if (validateUnsupportedServerOptimisticResourceWrite(action, path)) {
        return;
      }

      if (action.type.startsWith('app.member.') && !definition.security) {
        report(
          action.type,
          'refers to an app member action but the app doesn’t have a security definition',
          [...path, 'type'],
        );
        return;
      }

      if (
        ['app.member.register', 'app.member.properties.patch', 'app.member.current.patch'].includes(
          action.type,
        ) &&
        Object.values(
          (
            action as
              AppMemberCurrentPatchAction | AppMemberPropertiesPatchAction | AppMemberRegisterAction
          ).properties ?? {},
        )[0] &&
        definition.members?.properties
      ) {
        for (const propertyName of Object.keys(
          Object.values(
            (
              action as
                | AppMemberCurrentPatchAction
                | AppMemberPropertiesPatchAction
                | AppMemberRegisterAction
            ).properties ?? {},
          )[0],
        )) {
          if (!definition.members?.properties[propertyName]) {
            report(action.type, 'contains a property that doesn’t exist in app member properties', [
              ...path,
              'properties',
            ]);
          }
        }
      }

      if (action.type.startsWith('resource.')) {
        // All of the actions starting with `resource.` contain a property called `resource`.
        const { resource: resourceName, view } = action as ResourceGetActionDefinition;
        const resource = definition.resources?.[resourceName];
        const [, resourceAction] = action.type.split('.');

        // Optimistic concurrency is implicit via `data.$etag`; the explicit
        // `ifMatch` field used to live on the action schema and has been removed.
        if (
          ['update', 'patch', 'delete'].includes(resourceAction) &&
          'ifMatch' in (action as Record<string, unknown>)
        ) {
          report(
            action.type,
            'ifMatch is no longer accepted; resource writes use the implicit $etag carried in data',
            [...path, 'ifMatch'],
          );
          return;
        }

        if (!resource) {
          report(action.type, 'refers to a resource that doesn’t exist', [...path, 'resource']);
          return;
        }

        if (resource.offline) {
          if (path[0] === 'cron' || path[0] === 'webhooks') {
            report(
              action.type,
              'refers to an offline resource, which doesn’t exist on the server',
              [...path, 'resource'],
            );
          } else if (!offlineResourceActions.has(action.type)) {
            report(action.type, 'is not supported for an offline resource', [...path, 'type']);
          }
          for (const option of ['selectedGroupId', 'view'] as const) {
            if (option in action) {
              report(
                (action as ResourceGetActionDefinition)[option],
                'is not supported for an offline resource',
                [...path, option],
              );
            }
          }
          return;
        }

        // Webhook actions run on the server without checking resource permissions.
        if (!action.type.startsWith('resource.subscription.') && path[0] !== 'webhooks') {
          if (!definition.security) {
            report(action.type, 'missing security definition', [...path, 'resource']);
            return;
          }

          // IMPORTANT: Create a COPY of the permissions array to avoid mutating the definition
          const allPermissions = [...(definition.security.guest?.permissions || [])];

          if (definition.security?.cron) {
            allPermissions.push(...(definition.security.cron.permissions ?? []));
          }

          if (definition.security.roles) {
            const allRolePermissions = getAppRolePermissions(
              definition.security,
              Object.keys(definition.security.roles),
            );

            allPermissions.push(...allRolePermissions);
          }

          if (!hasResourcePermission(allPermissions, resourceName, resourceAction, view)) {
            report(
              action.type,
              'there is no one in the app who has permissions to use this action',
              [...path, 'resource'],
            );
            return;
          }

          if (
            ['update', 'patch'].includes(resourceAction) &&
            'optimistic' in action &&
            !hasResourcePermission(allPermissions, resourceName, 'get', view)
          ) {
            report(
              action.type,
              'there is no one in the app who has permissions to fetch this resource for optimistic writes',
              [...path, 'optimistic'],
            );
            return;
          }
        }
      }

      if (action.type === 'webhook') {
        const { name: webhookName } = action as WebhookActionDefinition;

        if (!definition.webhooks?.[webhookName]) {
          report(
            action.type,
            `webhook '${webhookName}' does not exist in the app's webhooks definition`,
            [...path, 'name'],
          );
          return;
        }

        // Check if anyone has permission to invoke this webhook
        if (definition.security) {
          // IMPORTANT: Create a COPY of the permissions array to avoid mutating the definition
          const webhookAllPermissions: CustomAppPermission[] = [
            ...(definition.security.guest?.permissions || []),
          ];

          if (definition.security?.cron) {
            webhookAllPermissions.push(...(definition.security.cron.permissions ?? []));
          }

          if (definition.security.roles) {
            const allRolePermissions = getAppRolePermissions(
              definition.security,
              Object.keys(definition.security.roles),
            );
            webhookAllPermissions.push(...allRolePermissions);
          }

          if (
            !webhookAllPermissions.some((permission) => {
              if (
                webhookPermissionPattern.test(permission) ||
                allWebhookPermissionPattern.test(permission)
              ) {
                const [, permissionWebhookName] = permission.split(':');
                return permissionWebhookName === 'all' || permissionWebhookName === webhookName;
              }
              return false;
            })
          ) {
            report(
              action.type,
              'there is no one in the app who has permissions to invoke this webhook',
              [...path, 'name'],
            );
            return;
          }
        }
      }

      if (action.type.startsWith('flow.')) {
        // TODO: path indexes are not sane. Raw-dogging the prefix is not sane.
        const page = definition.pages?.[Number(path[1])];
        if (page.type !== 'flow' && page.type !== 'loop') {
          report(
            action.type,
            'flow actions can only be used on pages with the type ‘flow’ or ‘loop’',
            [...path, 'type'],
          );
          return;
        }

        if (action.type === 'flow.cancel' && !page.actions?.onFlowCancel) {
          report(action.type, 'was defined but ‘onFlowCancel’ page action wasn’t defined', [
            ...path,
            'type',
          ]);
          return;
        }

        if (action.type === 'flow.finish' && !page.actions?.onFlowFinish) {
          report(action.type, 'was defined but ‘onFlowFinish’ page action wasn’t defined', [
            ...path,
            'type',
          ]);
          return;
        }

        if (action.type === 'flow.back' && path[3] === 0) {
          report(action.type, 'is not allowed on the first step in the flow', [...path, 'type']);
          return;
        }

        if (
          page.type === 'flow' &&
          action.type === 'flow.next' &&
          Number(path[3]) === page.steps.length - 1 &&
          !page.actions?.onFlowFinish
        ) {
          report(
            action.type,
            'was defined on the last step but ‘onFlowFinish’ page action wasn’t defined',
            [...path, 'type'],
          );
          return;
        }

        if (
          page.type === 'flow' &&
          action.type === 'flow.to' &&
          !page.steps.some((step) => step.name === action.step)
        ) {
          report(action.type, 'refers to a step that doesn’t exist', [...path, 'step']);
          return;
        }
      }

      if (action.type === 'link') {
        const { to } = action;

        if (
          typeof to === 'object' &&
          (!Array.isArray(to) ||
            (Array.isArray(to) && to.every((entry) => typeof entry === 'object')))
        ) {
          return;
        }

        if (typeof to === 'string' && urlRegex.test(to)) {
          return;
        }

        if (isAppLink(to)) {
          return;
        }

        const [toBase, toSub] = ([] as unknown[]).concat(to);
        // @ts-expect-error 2345 argument of type is not assignable to parameter of type
        // (strictNullChecks) - Severe
        const toPage = findPageByName(definition.pages, toBase);

        if (!toPage) {
          report(to, 'refers to a page that doesn’t exist', [...path, 'to']);
          return;
        }

        if (toPage.type !== 'tabs' && toSub) {
          report(toSub, 'refers to a sub page on a page that isn’t of type ‘tabs’ or ‘flow’', [
            ...path,
            'to',
            1,
          ]);
          return;
        }

        if (toPage.type === 'tabs' && toSub && Array.isArray(toPage.tabs)) {
          const subPage = toPage.tabs.find(({ name }) => name === toSub);
          if (!subPage) {
            report(toSub, 'refers to a tab that doesn’t exist', [...path, 'to', 1]);
          }
        }
      }
    },
  });
}

function validatePageActions(definition: AppDefinition, report: Report): void {
  iterApp(definition, {
    onPage(page, path) {
      if (page.type === 'container') {
        return;
      }

      const lifecycleActions = ['onLoad'];
      if (page.type === 'flow' || page.type === 'loop') {
        lifecycleActions.push('onFlowCancel', 'onFlowFinish');
      }
      const listen = page.events?.listen;

      for (const [name, event] of Object.entries(listen ?? {})) {
        if (lifecycleActions.includes(name)) {
          report(event, 'can not trigger a reserved page action', [
            ...path,
            'events',
            'listen',
            name,
          ]);
        } else if (!has(page.actions, name)) {
          report(event, 'does not match any page action', [...path, 'events', 'listen', name]);
        }
      }

      for (const [name, action] of Object.entries(page.actions ?? {})) {
        if (!lifecycleActions.includes(name) && !has(listen, name)) {
          report(action, 'is an unknown action for this page', [...path, 'actions', name]);
        }
      }
    },
  });
}

function validateEvents(
  definition: AppDefinition,
  blockVersions: Map<string, Map<string, BlockManifest>>,
  report: Report,
): void {
  const indexMap = new Map<
    number | string,
    {
      emitters: Map<string, Prefix[]>;
      listeners: Map<string, Prefix[]>;
    }
  >();

  function collect(prefix: Prefix, name: string, isEmitter: boolean): void {
    // The app itself emits this event when resources change.
    const [, changedResource] = /^resource:(.*):changed$/.exec(name) ?? [];
    if (changedResource != null) {
      if (isEmitter) {
        report(name, 'is emitted by the app itself, and can’t be emitted by a block', prefix);
      } else if (!has(definition.resources, changedResource)) {
        report(name, 'refers to a resource that doesn’t exist', prefix);
      }
      return;
    }

    const [firstKey, pageIndex] = prefix;

    let mapAtKey;

    // Ignore anything not part of controller or a page.
    // For example cron actions never support events.
    switch (firstKey) {
      case 'controller':
        if (!indexMap.has('controller')) {
          indexMap.set('controller', { emitters: new Map(), listeners: new Map() });
        }

        mapAtKey = indexMap.get('controller')!;

        break;
      case 'pages':
        if (typeof pageIndex !== 'number') {
          return;
        }

        if (!indexMap.has(pageIndex)) {
          indexMap.set(pageIndex, { emitters: new Map(), listeners: new Map() });
        }

        mapAtKey = indexMap.get(pageIndex)!;

        break;
      default:
        return;
    }

    const { emitters, listeners } = mapAtKey;

    const context = isEmitter ? emitters : listeners;

    if (!context.has(name)) {
      context.set(name, []);
    }

    const prefixes = context.get(name)!;
    prefixes.push(prefix);
  }

  iterApp(definition, {
    onController(controller, path) {
      if (!controller.events) {
        return;
      }

      if (controller.events.emit) {
        for (const [prefix, name] of Object.entries(controller.events.emit)) {
          collect([...path, 'events', 'emit', prefix], name, true);
        }
      }

      if (controller.events.listen) {
        for (const [prefix, name] of Object.entries(controller.events.listen)) {
          collect([...path, 'events', 'listen', prefix], name, false);
        }
      }
    },

    onAction(action, path) {
      if (action.type === 'dialog') {
        for (const block of action.blocks) {
          const versions = blockVersions.get(normalizeBlockName(block.type));
          const version = versions?.get(block.version);
          // XXX: what does this have to do with validating events?
          if (version?.layout === 'float') {
            report(
              block.version,
              'block with layout type: "'
                .concat(version.layout)
                .concat('" is not allowed in a dialog action'),
              [...path, 'type'],
            );
          }

          if (block.layout === 'float') {
            report(
              block,
              'block with layout type: "'
                .concat(block.layout)
                .concat('" is not allowed in a dialog action'),
              [...path, 'type'],
            );
          }
        }
        return;
      }
      if (action.type !== 'event') {
        return;
      }

      collect([...path, 'event'], action.event, true);
      if ('waitFor' in action && action.waitFor) {
        collect([...path, 'waitFor'], action.waitFor, false);
      }
    },

    onPage(page, path) {
      if (page.type !== 'container') {
        for (const [action, name] of Object.entries(page.events?.listen ?? {})) {
          collect([...path, 'events', 'listen', action], name, false);
        }
      }

      if (!(page.type === 'tabs') || page.tabs) {
        return;
      }

      if (page.definition?.events.emit) {
        for (const [prefix, name] of Object.entries(page.definition.events.emit)) {
          collect([...path, 'events', 'emit', prefix], name, true);
        }
      }

      if (page.definition?.events.listen) {
        for (const [prefix, name] of Object.entries(page.definition.events.listen)) {
          collect([...path, 'events', 'listen', prefix], name, false);
        }
      }
    },

    onBlock(block, path) {
      if (!block.events) {
        return;
      }

      if (block.events.emit) {
        for (const [prefix, name] of Object.entries(block.events.emit)) {
          collect([...path, 'events', 'emit', prefix], name, true);
        }
      }

      if (block.events.listen) {
        for (const [prefix, name] of Object.entries(block.events.listen)) {
          collect([...path, 'events', 'listen', prefix], name, false);
        }
      }
    },
  });

  let controllerEvents = {
    emitters: new Map<string, Prefix[]>(),
    listeners: new Map<string, Prefix[]>(),
  };

  if (indexMap.has('controller')) {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore 2322 null is not assignable to type (strictNullChecks)
    controllerEvents = { ...indexMap.get('controller') };
  }

  indexMap.delete('controller');

  for (const [name, prefixes] of controllerEvents.emitters.entries()) {
    const found = [...indexMap.values()].some(({ listeners }) => listeners.has(name));
    if (!found) {
      for (const prefix of prefixes) {
        report(name, 'does not match any listeners', prefix);
      }
    }
  }

  for (const [name, prefixes] of controllerEvents.listeners.entries()) {
    const found = [...indexMap.values()].some(({ emitters }) => emitters.has(name));
    if (!found) {
      for (const prefix of prefixes) {
        report(name, 'does not match any emitters', prefix);
      }
    }
  }

  for (const { emitters, listeners } of indexMap.values()) {
    for (const [name, prefixes] of listeners.entries()) {
      if (!emitters.has(name) && !controllerEvents.emitters.has(name)) {
        for (const prefix of prefixes) {
          report(name, 'does not match any event emitters', prefix);
        }
      }
    }
    for (const [name, prefixes] of emitters.entries()) {
      if (!listeners.has(name) && !controllerEvents.listeners.has(name)) {
        for (const prefix of prefixes) {
          report(name, 'does not match any event listeners', prefix);
        }
      }
    }
  }
}

export type BlockVersionsGetter = (blockMap: IdentifiableBlock[]) => Promisable<BlockManifest[]>;

/**
 * Validate an app definition.
 *
 * This check various conditions which can’t be validated using basic JSON schema validation.
 *
 * @param definition The app validation to check.
 * @param getBlockVersions A function for getting block manifests from block versions.
 * @param controllerImplementations App controller implementations of interfaces.
 * @param validatorResult If specified, error messages will be applied to this existing validator
 *   result.
 * @returns A validator result which contains all app validation violations.
 */
export async function validateAppDefinition(
  definition: AppDefinition,
  getBlockVersions: BlockVersionsGetter,
  controllerImplementations?: ProjectImplementations,
  validatorResult?: ValidatorResult,
): Promise<ValidatorResult> {
  let result = validatorResult;
  if (!result) {
    const validator = new Validator();
    result = validator.validate(definition, {});
  }

  if (!definition) {
    result.addError('App definition can not be null');
    return result;
  }

  const report: Report = (instance, message, path) => {
    result.errors.push(new ValidationError(message, instance, undefined, path));
  };
  const reportUnexpectedError = (error: unknown): void => {
    report(null, `Unexpected error: ${error instanceof Error ? error.message : error}`, []);
  };

  try {
    // IMPORTANT: Create a deep copy to prevent validation logic from mutating the original definition.
    // The imperative/procedural-style algorithms below (e.g., in validateActions) build up arrays
    // using .push(), which can accidentally mutate the original definition if passed by reference.
    // This clone acts as a safeguard against such side effects.
    const clonedDefinition = structuredClone(definition);

    const blocks = getAppBlocks(clonedDefinition);
    const blockVersions = await getBlockVersions(blocks);

    const blockVersionMap = new Map<string, Map<string, BlockManifest>>();
    for (const version of blockVersions) {
      if (!blockVersionMap.has(version.name)) {
        blockVersionMap.set(version.name, new Map());
      }
      blockVersionMap.get(version.name)!.set(version.version, version);
    }

    // Run each check on its own, so a check that fails does not keep the others from reporting.
    const check = (validate: () => void): void => {
      try {
        validate();
      } catch (error) {
        reportUnexpectedError(error);
      }
    };
    check(() => validateController(clonedDefinition, controllerImplementations, report));
    check(() => validateCronJobs(clonedDefinition, report));
    check(() => validateDefaultPage(clonedDefinition, report));
    check(() => validateHooks(clonedDefinition, report));
    check(() => validateIcons(clonedDefinition, report));
    check(() => validateIconReferences(clonedDefinition, blockVersionMap, report));
    check(() => validateLanguage(clonedDefinition, report));
    check(() => validateResourceReferences(clonedDefinition, report));
    check(() => validateOfflineResources(clonedDefinition, report));
    check(() => validateMembersSchema(clonedDefinition, report));
    check(() => validateNotFoundPage(clonedDefinition, report));
    check(() => validatePageParents(clonedDefinition, report));
    check(() => validatePhoneNumberDefinition(clonedDefinition, report));
    check(() => validateResourceSchemas(clonedDefinition, report));
    check(() => validateSecurity(clonedDefinition, report));
    check(() => validateBlocks(clonedDefinition, blockVersionMap, report));
    check(() => validateActions(clonedDefinition, report));
    check(() => validatePageActions(clonedDefinition, report));
    check(() => validateEvents(clonedDefinition, blockVersionMap, report));
    check(() => validateUniquePageNames(clonedDefinition, report));
    check(() => validateUniqueBlockNames(clonedDefinition, report));
    check(() => validateGridLayout(clonedDefinition, report));
  } catch (error) {
    reportUnexpectedError(error);
  }

  return result;
}
