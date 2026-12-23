// CSpell:ignore Includeable
import {
  assertKoaCondition,
  createResourceEtag,
  matchesResourceIfMatch,
  throwResourcePreconditionFailedKoaError,
} from '@appsemble/node-utils';
import { type Context } from 'koa';
import {
  type Includeable,
  type Model,
  type ModelStatic,
  type Transaction,
  type WhereOptions,
} from 'sequelize';

interface LockOptions<M extends Model> {
  context: Context;
  transaction: Transaction;
  Resource: ModelStatic<M>;
  where: WhereOptions;
  include?: Includeable[];
  ifMatch?: string | string[];
  resourceType: string;
  resourceId: number | string;
}

/**
 * Lock a single resource row for update, then enforce an `If-Match` precondition
 * against its current ETag inside the same transaction. Throws 404 if the row
 * does not match the where-clause, and 412 if the precondition fails.
 *
 * The hash is only computed when `ifMatch` is present — pay-for-play.
 *
 * @param options Lock target, transaction, and optional `If-Match` header value.
 * @returns The locked model instance.
 */
export async function lockResourceWithIfMatch<M extends Model>(
  options: LockOptions<M>,
): Promise<M> {
  const { context, transaction, Resource, where, include, ifMatch, resourceType, resourceId } =
    options;
  const locked = await Resource.findOne({
    where,
    include,
    lock: transaction.LOCK.UPDATE,
    transaction,
  });

  assertKoaCondition(locked != null, context, 404, 'Resource not found');

  if (ifMatch && !matchesResourceIfMatch(ifMatch, createResourceEtag(locked.toJSON()))) {
    throwResourcePreconditionFailedKoaError(context, resourceType, resourceId);
  }

  return locked;
}
