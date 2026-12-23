import { type AppMemberGroup, type AppMemberInfo } from '@appsemble/types';

import { appId } from './settings.js';

/**
 * What the device remembers of the session, for when the server can't be reached.
 */
export type StoredSession =
  // The app member who keeps using the app. Their roles and groups only determine what the app
  // shows, because the server checks the permissions of every request itself.
  | { status: 'active'; member: AppMemberInfo; groups: AppMemberGroup[] }
  // The app member who has to sign in again, or chooses to continue as a guest.
  | { status: 'refused'; memberId: string }
  // The app member who signed out, until the server has revoked their session.
  | { status: 'signed-out'; memberId: string | null };

const key = `appsemble-session-${appId}`;

export function readStoredSession(): StoredSession | null {
  return JSON.parse(localStorage.getItem(key) ?? 'null');
}

export function storeSession(session: StoredSession | null): void {
  if (session) {
    localStorage.setItem(key, JSON.stringify(session));
  } else {
    localStorage.removeItem(key);
  }
}
