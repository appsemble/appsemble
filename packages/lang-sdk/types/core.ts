import { type IconName } from '@fortawesome/fontawesome-common-types';
import { type OpenAPIV3 } from 'openapi-types';

import { type ActionDefinition } from './actionDefinition.js';
import { type BlockDefinition, type ControllerDefinition } from './block.js';
import { type CompanionContainerDefinition } from './container.js';
import { type LayoutPosition, type Navigation } from './layout.js';
import { type Remapper } from './remapper.js';
import { type ResourceDefinition } from './resource.js';
import { type AppRole, type ViewRole } from './roles.js';
import { type Security } from './security.js';
import { type Theme } from './theme.js';
import {
  type BuiltinPagesLayoutDefinition,
  type GridBreakpointsDefinition,
  type NavbarLayoutDefinition,
  type PageLayoutDefinition,
} from './gridLayout.js';

export type SettingName = 'email' | 'languages' | 'name' | 'password' | 'phoneNumber' | 'picture';

export type AppContentSecurityPolicy = Record<string, string[]>;

/**
 * A reference to an icon.
 *
 * A bare name refers to a Font Awesome icon. A name prefixed with `icon:` refers to a key in the
 * app’s `icons` registry, which maps it to an uploaded SVG asset.
 */
export type IconReference = IconName | `icon:${string}`;

export interface IconRegistryEntry {
  /**
   * The name of the app-level asset holding the icon’s SVG artwork.
   */
  asset: string;

  /**
   * Font Awesome icons this entry replaces throughout the app.
   */
  overrides?: IconName[];
}

/**
 * A mapping of semantic icon keys to the assets holding their artwork.
 */
export type IconRegistry = Record<string, IconRegistryEntry>;

export interface AppDefinition {
  /**
   * The name of the app.
   *
   * This determines the default path of the app.
   */
  name: string;

  /**
   * The description of the app.
   */
  description?: string;

  /**
   * The default language of the app.
   *
   * @default 'en'
   */
  defaultLanguage?: string;

  /**
   * The security definition of the app.
   *
   * This determines user roles and login behavior.
   */
  security?: Security;

  /**
   * The default page of the app.
   */
  defaultPage: string;

  /**
   * What is displayed when the URL does not match a page: the built-in page if `true`, otherwise the
   * page with this name.
   */
  notFoundPage?: string | true;

  /**
   * The settings for the layout of the app.
   */
  layout?: {
    /**
     * The location of the login button.
     *
     * @default 'navbar'
     */
    login?: LayoutPosition;

    /**
     * The location of the settings button.
     *
     * If set to `navigation`, it will only be visible if `login` is also visible in `navigation`.
     *
     * @default 'navbar'
     */
    settings?: LayoutPosition;

    /**
     * The location of the feedback button
     *
     * If set to `navigation`, it will only be visible if `login` is also visible in `navigation`.
     *
     * @default 'navbar'
     */
    feedback?: LayoutPosition;

    /**
     * The location of the install button.
     *
     * If set to `navigation`, it will only be visible if `login` is also visible in `navigation`.
     *
     * @default 'navbar'
     */
    install?: LayoutPosition;

    /**
     * The location of the debug button.
     *
     * If set to `navigation`, it will only be visible if `login` is also visible in `navigation`.
     *
     * @default 'hidden'
     */
    debug?: LayoutPosition;

    /**
     * Settings to be shown on the default settings page.
     */
    enabledSettings?: SettingName[];

    /**
     * The navigation type to use.
     *
     * If this is omitted, a collapsible side navigation menu is rendered on the left.
     * Top navigation is rendered in the title bar. When the title bar is hidden,
     * top navigation is rendered as side navigation.
     *
     * @default 'left-menu'
     */
    navigation?: Navigation;

    /**
     * The settings for displaying the app logo.
     */
    logo?: AppLogo;

    /**
     * The settings for displaying a tag in the header.
     */
    headerTag?: HeaderTag;

    /**
     * Whether to display app name or the page name in the title bar, displays pageName by default
     *
     */
    titleBarText?: 'appName' | 'pageName';

    /**
     * Whether to display a breadcrumb trail below the title bar.
     */
    breadcrumbs?: boolean;

    /**
     * Whether to hide the title bar from all pages in the app.
     */
    hideTitleBar?: boolean;

    /**
     * Whether to render the app logo on its own centered row above the top navigation.
     *
     * Only applies when `navigation` is set to `top`.
     */
    stackedHeader?: boolean;

    /**
     * Responsive grid layout for the top navigation header.
     *
     * Only applies when `navigation` is set to `top`. This cannot be combined with
     * `stackedHeader`.
     *
     * The available template areas are logo, name, navigation, and controls.
     * Each rendered area must be included and their first visual occurrence must follow that order.
     */
    navbar?: NavbarLayoutDefinition;

    /**
     * Responsive grid layout for the built-in pages of the app.
     *
     * Applies unchanged to every built-in page and every state of it. Without this, no built-in
     * page becomes a grid or gains a heading.
     *
     * The available template areas are `resend-banner`, `title`, `content`, and
     * `bottom-navigation`. Every rendered breakpoint places `content`, and each of the others is
     * either placed by every breakpoint or by none. Their first visual occurrence must follow that
     * order.
     */
    builtinPages?: BuiltinPagesLayoutDefinition;

    /**
     * Minimum viewport widths in pixels at which the tablet and desktop grid layouts apply.
     *
     * Applies to every responsive grid layout in the app, including pages and the navbar. The
     * mobile layout always applies from a width of 0. Each breakpoint must be smaller than the
     * next.
     */
    breakpoints?: GridBreakpointsDefinition;

    /**
     * Whether to hide the group dropdown.
     *
     * Set to `true` to hide it for all users, or provide a list of role names to hide it
     * only for members holding any of those roles.
     */
    hideGroupDropdown?: boolean | AppRole[];
  };

  /**
   * The strategy to use for apps to subscribe to push notifications.
   *
   * Either one strategy for all app members, or a strategy per role. If this is omitted, push
   * notifications can not be sent.
   */
  notifications?:
    | 'login'
    | 'opt-in'
    | 'startup'
    | {
        /**
         * The strategy for roles that aren't listed in `roles`, and for users without a role.
         */
        default?: 'login' | 'none' | 'opt-in' | 'startup';

        /**
         * The strategy per role.
         */
        roles: Record<AppRole, 'login' | 'none' | 'opt-in'>;
      };

  /**
   * The pages of the app.
   */
  pages: PageDefinition[];

  controller?: ControllerDefinition;

  members?: {
    phoneNumber?: AppMemberPhoneNumberDefinition;
    properties?: Record<string, AppMemberPropertyDefinition>;
  };

  /**
   * Resource definitions that may be used by the app.
   */
  resources?: Record<string, ResourceDefinition>;

  /**
   * The global theme for the app.
   */
  theme?: Partial<Theme>;

  /**
   * Custom icons that may be referenced as `icon:<key>` from pages, blocks, and login buttons.
   *
   * Each key maps to an app-level SVG asset by name.
   */
  icons?: IconRegistry;

  /**
   * Extra content security policy source expressions for the published app page.
   *
   * If specified, the published app page uses a stricter default CSP for broad directives such as
   * `connect-src`, `img-src`, `media-src`, `font-src`, and `object-src`. The configured sources
   * are then appended per directive.
   */
  contentSecurityPolicy?: AppContentSecurityPolicy;

  /**
   * Helper property that can be used to store YAML anchors.
   *
   * This is omitted any time the API serves the app definition.
   */
  anchors?: any[];

  /**
   * Cron jobs associated with the app.
   */
  cron?: Record<string, CronDefinition>;

  /**
   * Webhooks associated with the app.
   */
  webhooks?: Record<string, WebhookDefinition>;

  /**
   * Companion containers of the app.
   */
  containers?: CompanionContainerDefinition[];

  /**
   * Default registry to use when creating app companion containers.
   * Used to avoid writing the registry name in front of every image.
   */
  registry?: string;
}

/**
 * A candidate parent page, optionally scoped to a set of roles.
 */
export type PageParentDefinition = string | { page: string; roles?: string[] };

/**
 * The events a page listens to.
 */
export interface PageEventsDefinition {
  /**
   * A mapping of page action names to the names of the events that trigger them.
   */
  listen: Record<string, string>;
}

/**
 * This describes what a page will look like in the app.
 */
export interface BasePageDefinition {
  /**
   * The name of the page.
   *
   * This will be displayed at the *app bar* of each page and in the side menu,
   * unless {@link navTitle} is set.
   *
   * The name of the page is used to determine the URL path of the page.
   */
  name: string;

  /**
   * Whether or not the page name should be displayed in the *app bar*.
   */
  hideName?: boolean;

  /**
   * The name of the page when displayed in the navigation menu.
   *
   * Context property `name` can be used to access the name of the page.
   */
  navTitle?: Remapper;

  /**
   * Whether or not the page should be displayed in navigational menus.
   */
  hideNavTitle?: boolean;

  /**
   * The navigation type to use for the page.
   * Setting this will override the default navigation for the app.
   * Top navigation is rendered in the title bar. When the title bar is hidden,
   * top navigation is rendered as side navigation.
   */
  navigation?: Navigation | 'profileDropdown';

  /**
   * The page this page sits under in the breadcrumb hierarchy.
   *
   * A page name applies to every member. An entry carrying `roles` applies only to members holding
   * one of them. A list is resolved in order, so the first matching entry wins and an entry without
   * `roles` acts as the fallback.
   */
  parent?: PageParentDefinition | PageParentDefinition[];

  /**
   * A list of roles that may view the page.
   */
  roles?: ViewRole[];

  /**
   * An optional icon from the Font Awesome icon set, or an `icon:<key>` reference to the app’s
   * `icons` registry.
   *
   * This will be displayed in the navigation menu and the breadcrumb trail.
   */
  icon?: IconReference;

  /**
   * Page parameters can be used for linking to a page that should display a single resource.
   */
  parameters?: string[];

  /**
   * The global theme for the page.
   */
  theme?: Partial<Theme>;

  /**
   * A Remapper that resolves to a number to be visible in the side-menu.
   */
  badgeCount?: Remapper;

  /**
   * A mapping of actions that can be fired by the page to action handlers.
   *
   * These are the lifecycle actions of the page, such as `onLoad`, and the actions triggered by the
   * events the page listens to.
   */
  actions?: Record<string, ActionDefinition>;
}

/**
 * A subset of page for use within flow pages and tab pages.
 */
export interface SubPageDefinition {
  name: Remapper;
  roles?: ViewRole[];
  blocks: BlockDefinition[];
  layout?: PageLayoutDefinition;
}

export interface BasicPageDefinition extends BasePageDefinition {
  type?: 'page';
  blocks: BlockDefinition[];
  layout?: PageLayoutDefinition;
  events?: PageEventsDefinition;
}

export interface ContainerPageDefinition extends BasePageDefinition {
  type: 'container';
  pages: PageDefinition[];
}

export interface FlowPageDefinition extends BasePageDefinition {
  type: 'flow';

  steps: SubPageDefinition[];
  events?: PageEventsDefinition;

  /**
   * The method used to display the progress of the flow page.
   *
   * @default 'corner-dots'
   */
  progress?: 'corner-dots' | 'hidden';

  /**
   * Whether to retain the flow data when navigating away to another page outside the flow.
   *
   * By default the flow page retains it's data after navigating once. Set to false to clear it.
   *
   * @default true
   */
  retainFlowData?: boolean;
}

export interface LoopPageDefinition extends BasePageDefinition {
  type: 'loop';

  /**
   * Template step that the loop will pass data onto
   */
  foreach: SubPageDefinition;
  events?: PageEventsDefinition;

  /**
   * A mapping of actions that can be fired by the page to action handlers.
   */
  actions?: Record<string, ActionDefinition> & {
    onLoad: ActionDefinition;
  };

  /**
   * The method used to display the progress of the flow page.
   *
   * @default 'corner-dots'
   */
  progress?: 'corner-dots' | 'hidden';

  /**
   * Whether to retain the flow data when navigating away to another page outside the flow.
   *
   * By default the flow page retains it's data after navigating once. Set to false to clear it.
   *
   * @default true
   */
  retainFlowData?: boolean;

  /**
   * The page to display before the generated loop pages.
   */
  start?: SubPageDefinition;

  /**
   * The page to display after the generated loop pages.
   */
  end?: SubPageDefinition;
}

export interface AlternateTabsDefinition {
  foreach: SubPageDefinition;
  events: {
    listen?: Record<string, string>;
    emit?: Record<string, string>;
  };
}

export interface TabsPageDefinition extends BasePageDefinition {
  type: 'tabs';
  tabs?: SubPageDefinition[];
  definition?: AlternateTabsDefinition;
  events?: PageEventsDefinition;
}

export type PageDefinition =
  | BasicPageDefinition
  | ContainerPageDefinition
  | FlowPageDefinition
  | LoopPageDefinition
  | TabsPageDefinition;

/**
 * The definition of a cron job for an app.
 */
export interface CronDefinition {
  schedule: string;
  action: ActionDefinition;
}

/**
 * The definition of a webhook for an app.
 */
export interface WebhookDefinition {
  schema: OpenAPIV3.SchemaObject;
  action: ActionDefinition;
}

export interface AppMemberPhoneNumberDefinition {
  enable: boolean;
  required?: boolean;
}

export interface AppMemberPropertyDefinition {
  /**
   * The JSON schema to validate user properties against before sending it to the backend.
   */
  schema: OpenAPIV3.SchemaObject;

  /**
   * The resource that is referenced by this user property.
   */
  reference?: {
    resource: string;
  };
}

export interface HeaderTag {
  /**
   * The text to be displayed in the tag.
   */
  text: Remapper;

  /**
   * Whether to hide the tag.
   */
  hide: Remapper;
}

export interface AppLogo {
  /**
   * The location of the logo
   *
   * @default hidden
   */
  position?: 'hidden' | 'navbar';

  /**
   * The id or name of the app asset to use for the logo
   *
   * @default logo
   */
  asset?: string;
}
