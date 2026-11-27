/**
 * Where the active value of an app setting group comes from.
 *
 * A locked server value wins, then a locked organization value, then the app's own value, then the
 * organization's, then the server's.
 */
export type AppSettingSource = 'app' | 'organization' | 'server';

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
}

/**
 * The values of the app setting groups which apps inherit, without their secrets.
 */
export interface InheritedAppSettings {
  email: AppEmailConnection;
  login: AppLoginProvider;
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
