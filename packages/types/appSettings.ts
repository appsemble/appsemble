import { type IconReference } from '@appsemble/lang-sdk';

/**
 * Where the active value of an app setting group comes from.
 *
 * A locked server value wins, then a locked organization value, then the app's own value, then the
 * organization's, then the server's.
 */
export type AppSettingSource = 'app' | 'organization' | 'server';

/**
 * The PostgreSQL server on which the server creates app databases, without the password.
 */
export interface AppDatabaseServer {
  /**
   * The host of the database server.
   */
  host: string;

  /**
   * The port of the database server.
   */
  port: number;

  /**
   * The user which creates the app databases, and as which apps connect to them.
   */
  user: string;

  /**
   * Whether the connection uses TLS.
   */
  ssl: boolean;
}

/**
 * The outgoing email connection of an app, without its password.
 */
export interface AppEmailConnection {
  /**
   * The SMTP server host.
   */
  host: string;

  /**
   * The SMTP server port.
   */
  port: number;

  /**
   * Whether the connection uses implicit TLS.
   */
  secure: boolean;

  /**
   * The user to authenticate with.
   */
  user?: string;

  /**
   * The sender address, if it is not the user.
   */
  from?: string;

  /**
   * The sender name of emails which the app does not name itself.
   */
  name?: string;
}

/**
 * The Sentry project to which the app reports client-side errors.
 */
export interface AppSentrySettings {
  /**
   * The Sentry DSN.
   */
  dsn: string;

  /**
   * The Sentry environment to attach to events.
   */
  environment?: string;
}

/**
 * The OpenID Connect provider through which app members log in, without its client secret.
 */
export interface AppLoginProvider {
  /**
   * The issuer, from which the endpoints are discovered.
   */
  issuer: string;

  /**
   * The client ID of the apps at the provider.
   */
  clientId: string;

  /**
   * The label of the login button.
   */
  name: string;

  /**
   * The icon of the login button.
   */
  icon: string;

  /**
   * The scope to request.
   */
  scope: string;

  /**
   * The claim which holds the groups of the user, which role mappings match.
   */
  groupClaim: string;

  /**
   * Whether a login whose verified email address belongs to an app member logs in as that member.
   */
  trustEmail: boolean;
}

/**
 * The values of the app setting groups which apps inherit, without their secrets.
 */
export interface InheritedAppSettings {
  database: AppDatabaseServer;
  email: AppEmailConnection;
  login: AppLoginProvider;
  sentry: AppSentrySettings;
}

export type InheritedAppSettingGroup = keyof InheritedAppSettings;

/**
 * The values of the app setting groups which an app sets itself, without their secrets.
 */
export interface OwnAppSettings extends Pick<InheritedAppSettings, 'email' | 'sentry'> {
  /**
   * The database server which the deployment configuration gives the path of the app.
   */
  database: AppDatabaseServer;

  /**
   * The login buttons of the app's own OAuth2 secrets which have a client secret.
   */
  login: { icon: IconReference; id: number; name: string }[];
}

/**
 * The value an app inherits for a setting group, without its secrets.
 */
export interface InheritedAppSetting<G extends InheritedAppSettingGroup> {
  source: Exclude<AppSettingSource, 'app'>;
  value: InheritedAppSettings[G];

  /**
   * Whether the system administrator fixed the value, so an app cannot have its own.
   */
  locked: boolean;
}

/**
 * The value an app uses for a setting group, without its secrets.
 */
export type AppSetting<G extends InheritedAppSettingGroup> =
  InheritedAppSetting<G> | { source: 'app'; value: OwnAppSettings[G]; locked: false };
