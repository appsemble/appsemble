import { type EventEmitter } from 'events';

import { captureException } from '@sentry/browser';

import { appId } from './settings.js';

interface ResourceChange {
  resourceIds: (number | string)[];
  resourceType: string;
}

let channel: BroadcastChannel | undefined;

/**
 * Get the channel to the other tabs that show this app.
 *
 * @returns The channel, which does not deliver messages to the tab that sent them.
 */
function getChannel(): BroadcastChannel {
  channel ??= new BroadcastChannel(`appsemble-${appId}-resources`);
  return channel;
}

/**
 * Emit the event that resources changed.
 *
 * The change is already stored, so a listener that fails doesn’t make the action fail.
 *
 * @param ee The event emitter of the page.
 * @param change The resources that changed.
 * @param local Whether the page itself changed the resources.
 */
export function emitResourceChange(
  ee: EventEmitter,
  { resourceIds, resourceType }: ResourceChange,
  local: boolean,
): void {
  try {
    ee.emit(`resource:${resourceType}:changed`, { resourceIds, local });
  } catch (error: unknown) {
    captureException(error);
  }
}

/**
 * Tell the other tabs that resources on the device changed.
 *
 * The change is already stored, so if this fails, the action does not.
 *
 * @param change The resources that changed.
 */
export function broadcastResourceChange(change: ResourceChange): void {
  try {
    // eslint-disable-next-line unicorn/require-post-message-target-origin -- This is not a window.
    getChannel().postMessage(change);
  } catch (error: unknown) {
    captureException(error);
  }
}

/**
 * Emit the changes other tabs make to resources on the device.
 *
 * @param ee The event emitter of the page.
 * @returns A function to stop.
 */
export function listenToOtherTabs(ee: EventEmitter): () => void {
  const controller = new AbortController();
  getChannel().addEventListener(
    'message',
    ({ data }: MessageEvent<ResourceChange>) => emitResourceChange(ee, data, false),
    controller,
  );
  return () => controller.abort();
}
