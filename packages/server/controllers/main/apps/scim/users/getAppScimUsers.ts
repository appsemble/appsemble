import { uuid4Pattern } from '@appsemble/utils';
import { type Context } from 'koa';
import { type Filter, parse } from 'scim2-parse-filter';
import { col, fn, Op, where, type WhereOptions } from 'sequelize';

import { getAppDB } from '../../../../../models/index.js';
import { convertAppMemberToScimUser } from '../../../../../utils/scim.js';

export async function getAppScimUsers(ctx: Context): Promise<void> {
  const {
    pathParams: { appId },
    queryParams,
  } = ctx;
  const { filter } = queryParams;
  // RFC 7644 section 3.4.2.4 reads a startIndex below 1 as 1 and a negative count as 0.
  const count = Math.max(queryParams.count ?? 50, 0);
  const startIndex = Math.max(queryParams.startIndex ?? 1, 1);
  const { AppMember, Group, GroupMember } = await getAppDB(appId);
  const include = [
    {
      model: GroupMember,
      include: [
        {
          model: Group,
          required: false,
        },
      ],
    },
  ];

  /**
   * Convert a SCIM filter into a where clause for app members.
   *
   * Microsoft Entra ID only uses the `eq` and `and` operators. Before it updates the manager of a
   * user, it checks the current one using `id eq "<user id>" and manager eq "<manager id>"`.
   *
   * @param scimFilter The parsed SCIM filter.
   * @returns The where clause, or `undefined` if no app member matches the filter.
   */
  async function getWhereClause(scimFilter: Filter): Promise<WhereOptions | undefined> {
    if (scimFilter.op === 'and') {
      const clauses = await Promise.all(scimFilter.filters.map(getWhereClause));
      return clauses.every((clause) => clause != null) ? { [Op.and]: clauses } : undefined;
    }
    if (scimFilter.op !== 'eq' || typeof scimFilter.compValue !== 'string') {
      return;
    }

    const value = scimFilter.compValue;
    const attribute = scimFilter.attrPath
      .toLowerCase()
      .replace(/^urn:ietf:params:scim:schemas:extension:enterprise:2\.0:user:/, '');
    if (attribute === 'username') {
      return where(fn('LOWER', col('email')), value.toLowerCase());
    }
    if (attribute === 'externalid') {
      return { scimExternalId: value };
    }
    // App member IDs are UUIDs, so no other value matches.
    if (attribute === 'id' && uuid4Pattern.test(value)) {
      return { id: value };
    }
    if (attribute === 'manager' || attribute === 'manager.value') {
      const groupMembers = await GroupMember.findAll({
        attributes: ['AppMemberId'],
        where: { role: 'member' },
        include: [{ model: Group, attributes: [], where: { name: value } }],
      });
      return { id: groupMembers.map((groupMember) => groupMember.AppMemberId) };
    }
  }

  const whereClause = filter ? await getWhereClause(parse(filter)) : {};
  const members = whereClause
    ? await AppMember.findAndCountAll({
        // The included group memberships add a row per membership.
        distinct: true,
        limit: count,
        offset: startIndex - 1,
        order: [['id', 'ASC']],
        where: whereClause,
        include,
      })
    : { count: 0, rows: [] };

  ctx.body = {
    schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
    totalResults: members.count,
    startIndex,
    itemsPerPage: members.rows.length,
    Resources: members.rows.map((member) => convertAppMemberToScimUser(appId, member)),
  };
}
