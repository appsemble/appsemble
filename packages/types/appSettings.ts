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
 * The values of the app setting groups which apps inherit, without their secrets.
 */
export interface InheritedAppSettings {
  database: AppDatabaseServer;
  email: AppEmailConnection;
}

export type InheritedAppSettingGroup = keyof InheritedAppSettings;

/**
 * The value an app uses for a setting group, without its secrets.
 */
export interface AppSetting<G extends InheritedAppSettingGroup> {
  source: AppSettingSource;
  value: InheritedAppSettings[G];

  /**
   * Whether the system administrator fixed the value, so an app cannot have its own.
   */
  locked: boolean;
}
