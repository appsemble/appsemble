import { scimAssert, throwKoaError } from '@appsemble/node-utils';
import { type Context } from 'koa';

import { App, getAppDB } from '../../../../../models/index.js';
import { getCaseInsensitive } from '../../../../../utils/object.js';
import { convertAppMemberToScimUser } from '../../../../../utils/scim.js';

export async function patchAppScimUser(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, userId },
    request: { body },
  } = ctx;
  const app = await App.findByPk(appId);
  scimAssert(app != null, ctx, 404, 'App not found');

  const { AppMember, Group, GroupMember, sequelize } = await getAppDB(appId);
  const member = await AppMember.findOne({
    where: { id: userId },
    include: [
      {
        model: GroupMember,
        where: { role: 'member' },
        required: false,
        include: [Group],
      },
    ],
  });
  scimAssert(member != null, ctx, 404, 'User not found');

  const operations = getCaseInsensitive(body, 'operations');
  scimAssert(Array.isArray(operations), ctx, 400, 'Expected operations to be array');

  let managerId: string | undefined;

  // Using a const arrow function instead of a regular function statement here prevents
  // the function being hoisted, and therefore `member` being captured in a closure
  // as nullable before it can be asserted that it's not null.
  const replace = (path: string, value: unknown): void => {
    const lower = path.toLowerCase();
    if (lower === 'active') {
      // Some SCIM clients send `active` as the string `True` or `False`.
      scimAssert(
        typeof value === 'boolean' || typeof value === 'string',
        ctx,
        400,
        'Expected active to be a boolean',
      );
      member.scimActive = String(value).toLowerCase() === 'true';
      return;
    }
    scimAssert(typeof value === 'string', ctx, 400, 'Expected value to be a string');

    if (lower === 'externalid') {
      member.scimExternalId = value;
    } else if (lower === 'locale') {
      member.locale = value;
    } else if (lower === 'name.formatted') {
      member.name = value;
    } else if (lower === 'timezone') {
      member.timezone = value;
    } else if (lower === 'username') {
      member.email = value;
    } else if (lower === 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:user:manager') {
      if (!value || typeof value === 'string') {
        managerId = value;
      } else if (typeof value === 'object') {
        managerId = getCaseInsensitive(value, 'value') as string;
      }
    } else {
      throwKoaError(ctx, 400, `Unknown path: ${path}`);
    }
  };

  for (const operation of operations) {
    scimAssert(
      typeof operation === 'object' && operation != null,
      ctx,
      400,
      'Expected operation to be an object',
    );

    let op = getCaseInsensitive(operation, 'op');
    scimAssert(typeof op === 'string', ctx, 400, 'Only add and replace operations are supported');
    op = op.toLowerCase();
    scimAssert(
      op === 'add' || op === 'replace',
      ctx,
      400,
      'Only add and replace operations are supported',
    );

    const value = getCaseInsensitive(operation, 'value');
    if (typeof value === 'string' || typeof value === 'boolean') {
      const path = getCaseInsensitive(operation, 'path');
      scimAssert(typeof path === 'string', ctx, 400, 'Expected path to be string');

      replace(path, value);
    } else if (typeof value === 'object' && value != null) {
      for (const [key, val] of Object.entries(value)) {
        if (typeof val === 'string' || typeof val === 'boolean') {
          replace(key, val);
        }
      }
    } else {
      throwKoaError(ctx, 400, 'Expected value to be string or object');
    }
  }

  await sequelize.transaction(async (transaction) => {
    const promises: Promise<unknown>[] = [member.save({ transaction })];
    if (managerId != null && managerId !== '') {
      const appMembers = await AppMember.findAll();
      let group = await Group.findOne({
        where: { name: managerId },
        include: [{ model: GroupMember, as: 'Members', required: false }],
      });

      if (!group) {
        group = await Group.create({ name: managerId }, { transaction });
      }

      if (!group.Members?.some((m) => m.AppMemberId === member.id)) {
        promises.push(
          GroupMember.create(
            {
              GroupId: group.id,
              AppMemberId: member.id,
              role: 'member',
            },
            { transaction },
          ),
        );
      }

      // Check if manager has an AppMember account, but isn't assigned to the group yet
      if (
        appMembers.some((m) => m.id === managerId) &&
        !group.Members?.some((m) => m.AppMemberId === managerId)
      ) {
        promises.push(
          GroupMember.create(
            {
              GroupId: group.id,
              AppMemberId: managerId,
              role: 'manager',
            },
            { transaction },
          ),
        );
      }

      promises.push(group.save({ transaction }));
    }
    return Promise.all(promises);
  });

  ctx.body = convertAppMemberToScimUser(appId, member);
}
