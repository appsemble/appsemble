import { scimAssert } from '@appsemble/node-utils';
import { uuid4Pattern } from '@appsemble/utils';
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

  // `null` removes the manager.
  let managerId: string | null | undefined;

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
    if (lower === 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:user:manager') {
      // RFC 7643 section 4.3 defines the manager as a complex attribute, but some SCIM clients
      // send its value only.
      const id =
        typeof value === 'object' && value != null ? getCaseInsensitive(value, 'value') : value;
      scimAssert(typeof id === 'string', ctx, 400, 'Expected manager to be a string');
      managerId = id;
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
    } else {
      scimAssert(false, ctx, 400, `Unknown path: ${path}`);
    }
  };

  const remove = (path: string): void => {
    const lower = path.toLowerCase();
    if (lower === 'locale') {
      member.set('locale', null);
    } else if (lower === 'name.formatted') {
      member.set('name', null);
    } else if (lower === 'timezone') {
      member.set('timezone', null);
    } else if (lower === 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:user:manager') {
      managerId = null;
    } else {
      // Required and unknown attributes can't be removed.
      scimAssert(false, ctx, 400, `Cannot remove ${path}`);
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
    scimAssert(
      typeof op === 'string',
      ctx,
      400,
      'Only add, remove, and replace operations are supported',
    );
    op = op.toLowerCase();
    scimAssert(
      op === 'add' || op === 'remove' || op === 'replace',
      ctx,
      400,
      'Only add, remove, and replace operations are supported',
    );

    const value = getCaseInsensitive(operation, 'value');
    const path = getCaseInsensitive(operation, 'path');
    if (op === 'remove') {
      scimAssert(typeof path === 'string', ctx, 400, 'Expected path to be string');
      remove(path);
    } else if (path == null && typeof value === 'object' && value != null) {
      for (const [key, val] of Object.entries(value)) {
        if (typeof val === 'string' || typeof val === 'boolean') {
          replace(key, val);
        }
      }
    } else {
      scimAssert(typeof path === 'string', ctx, 400, 'Expected path to be string');
      replace(path, value);
    }
  }

  await sequelize.transaction(async (transaction) => {
    const promises: Promise<unknown>[] = [member.save({ transaction })];
    if (managerId !== undefined && managerId !== '') {
      // A user has one manager, so they leave the group of their previous manager.
      promises.push(
        GroupMember.destroy({
          where: {
            id: member.GroupMembers.filter(({ Group: group }) => group?.name !== managerId).map(
              ({ id }) => id,
            ),
          },
          transaction,
        }),
      );
    }
    if (managerId) {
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
        !group.Members?.some((m) => m.AppMemberId === managerId) &&
        uuid4Pattern.test(managerId) &&
        (await AppMember.count({ where: { id: managerId } }))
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
  await member.reload();

  ctx.body = convertAppMemberToScimUser(appId, member);
}
