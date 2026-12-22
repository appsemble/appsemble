import equal from 'fast-deep-equal';
import { type DBSchema, type IDBPDatabase, openDB } from 'idb';

import { appId } from '../settings.js';

/**
 * A resource that is stored on the device.
 */
export interface OfflineResource {
  /**
   * The app member the resource belongs to, or `guest`.
   */
  owner: string;

  /**
   * The name of the resource type.
   */
  type: string;

  id: string;
  created: string;
  updated: string;

  /**
   * How many times the data was written.
   */
  revision: number;

  data: Record<string, unknown>;
}

interface OfflineResourceSchema extends DBSchema {
  resources: { key: [owner: string, type: string, id: string]; value: OfflineResource };
}

const owner = 'guest';

let dbPromise: Promise<IDBPDatabase<OfflineResourceSchema>> | undefined;

function getDB(): Promise<IDBPDatabase<OfflineResourceSchema>> {
  if (!dbPromise) {
    const reset = (): void => {
      dbPromise = undefined;
    };
    dbPromise = openDB<OfflineResourceSchema>(`appsemble-${appId}-resources`, 1, {
      upgrade(db) {
        db.createObjectStore('resources', { keyPath: ['owner', 'type', 'id'] });
      },
      // An app version with a newer database is opened in another tab, which has to wait until this
      // connection is closed.
      blocking(currentVersion, blockedVersion, event) {
        (event.target as IDBDatabase).close();
        reset();
      },
      terminated: reset,
    });
    dbPromise.catch(reset);
  }
  return dbPromise;
}

/**
 * Read all resources of a type.
 *
 * @param type The name of the resource type.
 * @returns The resources, in no particular order.
 */
export async function readResources(type: string): Promise<OfflineResource[]> {
  const db = await getDB();
  // An array sorts after every string, so this range holds every ID.
  return db.getAll('resources', IDBKeyRange.bound([owner, type], [owner, type, []]));
}

/**
 * Read a resource.
 *
 * @param type The name of the resource type.
 * @param id The ID of the resource.
 * @returns The resource, or undefined if it does not exist.
 */
export async function readResource(type: string, id: string): Promise<OfflineResource | undefined> {
  const db = await getDB();
  return db.get('resources', [owner, type, id]);
}

/**
 * Create a resource.
 *
 * @param type The name of the resource type.
 * @param data The data of the resource.
 * @returns The created resource.
 */
export async function createResource(
  type: string,
  data: Record<string, unknown>,
): Promise<OfflineResource> {
  const now = new Date().toISOString();
  const resource: OfflineResource = {
    owner,
    type,
    id: crypto.randomUUID(),
    created: now,
    updated: now,
    revision: 1,
    data,
  };
  const db = await getDB();
  await db.add('resources', resource);
  return resource;
}

/**
 * Change or delete a resource.
 *
 * The resource is read and written in one transaction, so changes from several tabs apply one
 * after another.
 *
 * @param type The name of the resource type.
 * @param id The ID of the resource.
 * @param change A function that gets the stored resource, and returns its new data, or null to
 *   delete it. If it throws, the stored resource stays as it is.
 * @returns The resource as it is stored afterwards, null if it is deleted, or undefined if it does
 *   not exist.
 */
export async function changeResource(
  type: string,
  id: string,
  change: (resource: OfflineResource) => Record<string, unknown> | null,
): Promise<OfflineResource | null | undefined> {
  const db = await getDB();
  const transaction = db.transaction('resources', 'readwrite');
  // A failed write also rejects this promise, which is only awaited after the writes.
  transaction.done.catch(() => null);
  const key: [string, string, string] = [owner, type, id];
  const stored = await transaction.store.get(key);
  let result: OfflineResource | null | undefined = stored;
  if (stored) {
    const data = change(stored);
    if (!data) {
      await transaction.store.delete(key);
      result = null;
    } else if (!equal(data, stored.data)) {
      result = {
        ...stored,
        data,
        revision: stored.revision + 1,
        updated: new Date().toISOString(),
      };
      await transaction.store.put(result);
    }
  }
  await transaction.done;
  return result;
}
