import { type EventEmitter } from 'events';

import { type ShowMessage } from './components/MessagesProvider/index.js';
import {
  type ActionDefinition,
  type AppConfigEntryGetter,
  type AppDefinition,
  type BlockDefinition,
  type IconReference,
  type MessageGetter,
  type Remapper,
} from '@appsemble/lang-sdk';
import {
  type AppMemberGroup,
  type AppMemberInfo,
  type BlockManifest,
  type Group,
  type ProjectImplementations,
  type ResourceSubscribableAction,
  type UserInfo,
} from '@appsemble/types';
import { type RefObject } from 'preact';
import { type Dispatch } from 'preact/hooks';
import { type navigate } from 'wouter-preact/use-browser-location';
import { type JsonValue } from 'type-fest';

import { type ActionCreators } from './utils/actions/index.js';
import { type AppStorage } from './utils/storage.js';

declare module '@appsemble/sdk' {
  // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style
  interface Actions {
    [K: string]: ActionDefinition;
  }

  // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style
  interface EventEmitters {
    [K: string]: never;
  }

  // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style
  interface EventListeners {
    [K: string]: never;
  }

  // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style
  interface Parameters {
    [K: string]: JsonValue;
  }

  // eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style
  interface Messages {
    [K: string]: Record<string, string>;
  }
}

export interface User extends UserInfo {
  scope: string;
}

export interface Login {
  icon: IconReference;
  id: number | 'inherited';
  name: string;
  type: 'oauth2' | 'saml';
}

declare global {
  interface Window {
    /**
     * This boolean indicates if Appsemble has loaded normally.
     *
     * If this is not been set, this means Appsemble didn’t load, probably because it doesn’t
     * recognize newer JavaScript features.
     */
    appsembleHasLoaded: boolean;

    settings: {
      apiUrl: string;
      appControllerCode: string;
      appControllerImplementations: ProjectImplementations;
      blockManifests: BlockManifest[];
      bulmaVersion: string;
      staticAssets?: string[];
      pageManifests: ProjectImplementations;
      vapidPublicKey: string;
      assetIds: Record<string, string>;
      id: number;
      definition: AppDefinition;
      demoMode: boolean;
      languages: string[];
      logins: Login[];
      sentryDsn: string;
      sentryEnvironment: string;
      showAppsembleLogin: boolean;
      showAppsembleOAuth2Login: boolean;
      enableSelfRegistration: boolean;
      showDemoLogin: boolean;
      appUpdated: string;
      snapshotId?: number;
      displayAppMemberName?: boolean;
      displayInstallationPrompt?: boolean;
      e2e?: boolean;
      supportedLanguages: string[];
      totp: 'disabled' | 'enabled' | 'required';
      passwordToken?: string;
      uploadChunkSize: number;
    };
  }
}

export interface ShowDialogParams {
  actionCreators: ActionCreators;
  blocks: BlockDefinition[];
  closable?: boolean;
  data: any;
  close: () => void;
  fullscreen: boolean;
  prefix: string;
  prefixIndex: string;

  /**
   * The signal of the actions that open the dialog, which own the action chains of its blocks.
   */
  signal?: AbortSignal;
  title?: Remapper;
}

export type ShowDialogAction = (params: ShowDialogParams) => () => void;
export interface ShowShareDialogParams {
  url?: string;
  text?: string;
  title?: string;
}
export type ShowShareDialog = (params: ShowShareDialogParams) => Promise<void>;

export interface FlowActions {
  back: (data: any) => Promise<any>;
  cancel: (data: any) => Promise<any>;
  finish: (data: any) => Promise<any>;
  next: (data: any) => Promise<any>;
  to: (data: any, step: string) => Promise<any>;
}

/**
 * Remap data in the context of a page.
 *
 * By default this uses the current location and loop step. Pass `received` to use those of the
 * moment an event was received.
 */
export type PageRemap = (
  remapper: Remapper,
  data: any,
  context?: Record<string, any>,
  received?: { stepRef?: RefObject<unknown>; url?: string },
) => any;

/**
 * The app member or guest the app is shown to, from the moment they sign in or out until someone
 * else does.
 */
export interface SessionOwner {
  readonly id: number;
  isActive: boolean;
}

export interface MakeActionParameters<D extends ActionDefinition> {
  appDefinition: AppDefinition;
  getAppMessage: MessageGetter;
  getAppVariable?: AppConfigEntryGetter;
  appStorage: AppStorage;
  definition: D;
  extraCreators?: ActionCreators;
  flowActions?: FlowActions;
  navigate?: typeof navigate;
  pageReady: Promise<void>;
  params: Readonly<Record<string, string | undefined>>;
  showShareDialog?: ShowShareDialog;
  showDialog?: ShowDialogAction;
  prefix: string;
  prefixIndex: string;
  pushNotifications: ServiceWorkerRegistrationContextType;
  ee: EventEmitter;

  /**
   * Get the signal of the action owner (a block or page visit).
   *
   * The signal is aborted when that owner is unmounted, so its actions can no longer emit events
   * into blocks that are mounted afterwards.
   */
  getSignal?: () => AbortSignal | undefined;

  /**
   * The owner whose action chains these are.
   */
  owner?: SessionOwner;

  /**
   * Called before each action of a chain.
   *
   * Return false to skip the action and continue with its input, or throw to stop the chain.
   */
  shouldDispatch?: (type: ActionDefinition['type']) => boolean;
  remap: (remapper: Remapper, data: any, context?: Record<string, any>) => any;
  showMessage?: ShowMessage;
  getAppMemberInfo: () => AppMemberInfo;
  passwordLogin: (params: { username: string; password: string }) => Promise<SessionOwner>;
  passwordLogout: () => Promise<SessionOwner | null>;
  setAppMemberInfo: Dispatch<AppMemberInfo>;
  appMemberGroups: AppMemberGroup[];
  addAppMemberGroup: (group: Group) => void;
  getAppMemberSelectedGroup: () => AppMemberGroup;
  setAppMemberSelectedGroup: (groupId: null | number) => AppMemberGroup | null;
  refetchDemoAppMembers: () => Promise<void>;
}

export type Permission = NotificationPermission | 'pending';

export interface ServiceWorkerRegistrationContextType {
  subscribe: (
    resourceActionsToSubscribeTo?: {
      resourceType: string;
      action: ResourceSubscribableAction;
    }[],
  ) => Promise<PushSubscription>;
  unsubscribe: () => Promise<boolean>;
  permission: Permission;
  subscription: PushSubscription;
  requestPermission: () => Promise<NotificationPermission>;
  update: () => void;
}
