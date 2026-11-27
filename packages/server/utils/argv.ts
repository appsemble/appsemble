export interface Argv {
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // Logging                                                                                      //
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  /**
   * Amount by which the logging verbosity is decreased from its default.
   */
  quiet: number;

  /**
   * Amount by which the logging verbosity is increased from its default.
   */
  verbose: number;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // Hosting                                                                                      //
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  /**
   * The hostname on which Appsemble Studio is served.
   */
  host: string;

  /**
   * Whether or not to force the protocol to HTTPS.
   *
   * @default false
   */
  forceProtocolHttps: boolean;

  /**
   * The port on which Appsemble should be started.
   *
   * @default 9999
   */
  port: number;

  /**
   * This should be true of the HTTP proxy protocol is used.
   *
   * @default false
   */
  proxy: boolean;

  /**
   * The app secret. This is used for various things.
   */
  secret: string;

  /**
   * The key used for all the data that is encrypted using AES.
   */
  aesSecret: string;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // DNS                                                                                          //
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  /**
   * The strategy used to configure DNS.
   */
  appDomainStrategy: string;

  /**
   * The name of the Kubernetes server that’s serving Appsemble.
   */
  serviceName: string;

  /**
   * The exposed port of the Kubernetes server that’s serving Appsemble.
   */
  servicePort: string;

  /**
   * The hostname on which the Kubernetes API is available.
   *
   * @default 'kubernetes.default.svc'
   */
  kubernetesServiceHost: string;

  /**
   * The port on which the Kubernetes API is available.
   *
   * @default 443
   */
  kubernetesServicePort: number | string;

  /**
   * Kubernetes annotations to apply to the ingress as a JSON string.
   */
  ingressAnnotations: string;

  /**
   * The class name of the ingress.
   *
   * @default 'nginx'
   */
  ingressClassName: string;

  /**
   * The name of the cert-manager issuer to use for apps.
   */
  issuer?: string;

  /**
   * The name of the cert-manager cluster issuer to use for apps.
   */
  clusterIssuer?: string;

  /**
   * The provider which serves the DNS zone of the deployment.
   */
  dnsProvider?: string;

  /**
   * The name of the DNS zone which contains the organization host names.
   */
  dnsZone?: string;

  /**
   * The token used to authenticate with the API of the DNS provider.
   */
  dnsToken?: string;

  /**
   * The IP addresses the organization host names resolve to, comma separated.
   */
  dnsTargets?: string;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // Database                                                                                     //
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  /**
   * The hostname of the database.
   */
  databaseHost: string;

  /**
   * The port on which the database is accessed.
   */
  databasePort: number;

  /**
   * The username used to access the database.
   */
  databaseUser: string;

  /**
   * The password used to access the database.
   */
  databasePassword: string;

  /**
   * The name of the database to use.
   */
  databaseName: string;

  /**
   * Whether or not to use SSL for the database connection.
   *
   * @default false
   */
  databaseSsl: boolean;

  /**
   * The URL for the database. This replaces all other database options.
   */
  databaseUrl: string;

  /**
   * The version to migrate to.
   */
  migrateTo: string;

  /**
   * Whether to enable Sequelize benchmark mode to log query execution times.
   *
   * @default false
   */
  databaseBenchmark: boolean;

  /**
   * Threshold in milliseconds above which queries are logged as warnings.
   *
   * @default 100
   */
  slowQueryThreshold: number;

  /**
   * The maximum number of app databases to keep cached.
   *
   * Each cached app database holds a Sequelize instance with its own connection pool and model
   * definitions. The least recently used instance is closed and evicted when the limit is
   * exceeded.
   *
   * @default 200
   */
  appDbCacheLimit: number;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // Valkey                                                                                       //
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  /**
   * The hostname of the Valkey server.
   */
  valkeyHost: string;

  /**
   * The port on which Valkey is accessed.
   *
   * @default 6379
   */
  valkeyPort: number;

  /**
   * The username used to access Valkey.
   *
   * @default 'default'
   */
  valkeyUsername: string;

  /**
   * The password used to access Valkey.
   */
  valkeyPassword: string;

  /**
   * Whether or not to use TLS for the Valkey connection.
   *
   * @default false
   */
  valkeyTls: boolean;

  /**
   * The TTL in seconds for cached app-serving metadata. Set to 0 to disable the cache.
   *
   * @default 300
   */
  appServingCacheTtl: number;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // SSL                                                                                          //
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  /**
   * Whether or not to use SSL
   *
   * @default false
   */
  ssl: boolean;

  /**
   * Either the SSL key as a string or as a path to the file to use.
   */
  sslKey: string;

  /**
   * Either the SSL certificate as a string or as a path to the file to use.
   */
  sslCert: string;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // Stripe                                                                                       //
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  /**
   * The Stripe API key to use.
   */
  stripeApiSecretKey: string;

  /**
   * The Stripe secret to use for verifying incoming requests.
   */
  stripeWebhookSecret: string;

  /**
   * Whether to update recorded Stripe responses used for tests.
   */
  updateStripeResponses: boolean;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // SMTP                                                                                         //
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  /**
   * The SMTP sender to use.
   */
  smtpFrom: string;

  /**
   * The SMTP server host to use.
   */
  smtpHost: string;

  /**
   * The SMTP server port to use.
   */
  smtpPort: number;

  /**
   * The username to use for authenticating to the SMTP server.
   */
  smtpUser: string;

  /**
   * The password to use for authenticating to the SMTP server.
   */
  smtpPass: string;

  /**
   * Whether or not to use the secure SMTP protocol.
   *
   * @default false
   */
  smtpSecure: boolean;

  /**
   * Whether apps must send email through the SMTP server of the server, even when their
   * organization or the app has its own.
   */
  appEmailLocked?: boolean;

  /**
   * Secret used to authorize incoming postal webhooks.
   *
   * @default false
   */
  postalSecret: string;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // IMAP
  // //////////////////////////////////////////////////////////////////////////////////////////// //

  /**
   * The IMAP server host to use.
   */
  imapHost: string;

  /**
   * The IMAP server port to use.
   */
  imapPort: number;

  /**
   * The username to use for authenticating to the IMAP server.
   */
  imapUser: string;

  /**
   * The password to use for authenticating to the IMAP server.
   */
  imapPass: string;

  /**
   * Whether or not to use the secure IMAP protocol.
   *
   * @default false
   */
  imapSecure: boolean;

  /**
   * Whether or not to copy sent messages to the sent folder.
   * Experimental
   *
   * @default false
   */
  imapCopyToSentFolder: boolean;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // App email quotas                                                                             //
  // //////////////////////////////////////////////////////////////////////////////////////////// //

  /**
   * Whether or not to set a quota on the number of emails that can be sent per app per day.
   *
   * @default false
   */
  enableAppEmailQuota: boolean;

  /**
   * A maximum number of emails that can be sent per app per day.
   *
   * Not applied to system emails/emails from apps with custom mail settings.
   *
   * @default 10
   */

  dailyAppEmailQuota: number;

  /**
   * Whether or not to send an email to the app owner when the app email quota is reached.
   *
   * @default false
   */
  enableAppEmailQuotaAlerts: boolean;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // Sentry                                                                                       //
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  /**
   * The DSN to use for sending crash reports to Sentry.
   */
  sentryDsn: string;

  /**
   * The Sentry environment to use for crash reports.
   */
  sentryEnvironment: string;

  /**
   * Domain wildcards for apps where Sentry integration should be injected if Sentry is configured
   */
  sentryAllowedDomains?: string;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // OAuth2                                                                                       //
  // //////////////////////////////////////////////////////////////////////////////////////////// //

  /**
   * The client ID for authenticating users using GitHub.
   */
  githubClientId: string;

  /**
   * The client secret for authenticating users using GitHub.
   */
  githubClientSecret: string;

  /**
   * The client ID for authenticating users using GitLab.
   */
  gitlabClientId: string;

  /**
   * The client secret for authenticating users using GitLab.
   */
  gitlabClientSecret: string;

  /**
   * The client ID for authenticating users using Google.
   */
  googleClientId: string;

  /**
   * The client secret for authenticating users using Google.
   */
  googleClientSecret: string;

  /**
   * The comma separated OpenID Connect issuers which Studio-managed organization single sign-on may
   * use.
   */
  organizationSsoIssuers?: string;

  /**
   * The OpenID Connect issuer through which apps log in unless their organization or the app sets
   * another login provider.
   */
  appLoginIssuer?: string;

  /**
   * The client ID of apps at the default app login provider.
   */
  appLoginClientId?: string;

  /**
   * The client secret of apps at the default app login provider.
   */
  appLoginClientSecret?: string;

  /**
   * The login button label of the default app login provider.
   */
  appLoginName?: string;

  /**
   * The login button icon of the default app login provider.
   */
  appLoginIcon?: string;

  /**
   * The scope apps request from the default app login provider.
   */
  appLoginScope?: string;

  /**
   * The claim of the default app login provider which holds the groups of a user.
   */
  appLoginGroupClaim?: string;

  /**
   * Whether all apps log in through the default app login provider, even when their organization or
   * the app has its own.
   */
  appLoginLocked?: boolean;

  // //////////////////////////////////////////////////////////////////////////////////////////// //
  // Miscellaneous                                                                                //
  // //////////////////////////////////////////////////////////////////////////////////////////// //
  /**
   * Whether or not user registration should be disabled on the server.
   *
   * @default false
   */
  disableRegistration: boolean;

  /**
   * Whether or not to reject new passwords that appear in the Have I Been Pwned Pwned Passwords
   * data set.
   *
   * @default false
   */
  rejectBreachedPasswords: boolean;

  /**
   * The remote to use synchronizing blocks.
   *
   * @example 'https://appsemble.app'
   */
  remote: string;

  /**
   * How many minutes are between each cron job run.
   *
   * @default 5
   */
  interval: number;

  /**
   * Used to authenticate the admin users e.g., for newsletter-related endpoints.
   *
   * If not set, related operations will return 401.
   *
   * @default undefined
   */
  adminApiSecret: string;

  /**
   * The number of replicas to scale a deployment to.
   *
   * @default 0
   */
  scaleTo: number;

  /**
   * The host of the Amazon S3 compatible object storage server
   *
   * default undefined
   */
  s3Host: string;

  /**
   * The port of the Amazon S3 compatible object storage server
   *
   * default 9000
   */
  s3Port: number;

  /**
   * Whether ssl should be used for the Amazon S3 compatible object storage server
   *
   * default true
   */
  s3Secure: boolean;

  /**
   * The access key of the Amazon S3 compatible object storage server
   *
   * default undefined
   */
  s3AccessKey: string;

  /**
   * The secret key of the Amazon S3 compatible object storage server
   *
   * default undefined
   */
  s3SecretKey: string;

  /**
   * The single, pre-provisioned bucket that holds all app and block assets.
   *
   * When unset, every app gets its own bucket and block assets live in the `appsemble-block-assets`
   * bucket.
   *
   * default undefined
   */
  s3Bucket: string;

  /**
   * The prefix the name of an app’s own bucket must start with. When unset, apps cannot name their own bucket.
   *
   * default undefined
   */
  s3AppBucketPrefix: string;

  /**
   * The region to sign requests to the Amazon S3 compatible object storage server for
   *
   * default us-east-1
   */
  s3Region: string;

  /**
   * Whether to address buckets in the URL path instead of as a subdomain of the endpoint
   *
   * default true
   */
  s3PathStyle: boolean;

  /**
   * The base URL for block assets stored in S3 compatible object storage.
   *
   * default undefined
   */
  blockAssetsBaseUrl: string;

  /**
   * Enable dry run for reconcile-dns command
   *
   * @default true
   */
  dryRun: boolean;

  /**
   * If specified, certificates for ingresses for custom domains of apps and app collections will
   * not be issued
   *
   * @default false
   */
  skipCustomDomains: boolean;

  /**
   * The name of the bucket to store backups in
   *
   * @default appsemble-backups-exampleenv
   */
  backupsBucket: string;

  /**
   * The prefix for the backup files before their timestamp
   *
   * @default appsemble_backup
   */
  backupsFilename?: string;

  /**
   * The host of the Amazon S3 compatible object storage server for the backups
   *
   * default undefined
   */
  backupsHost: string;

  /**
   * The port of the Amazon S3 compatible object storage server for the backups
   *
   * default 443
   */
  backupsPort?: number;

  /**
   * Whether ssl should be used for the Amazon S3 compatible object storage server for the backups
   *
   * default true
   */
  backupsSecure?: boolean;

  /**
   * The access key of the Amazon S3 compatible object storage server for the backups
   *
   * default undefined
   */
  backupsAccessKey: string;

  /**
   * The secret key of the Amazon S3 compatible object storage server for the backups
   *
   * default undefined
   */
  backupsSecretKey: string;

  /**
   * The region to sign requests to the Amazon S3 compatible object storage server for the backups
   * for
   *
   * default us-east-1
   */
  backupsRegion?: string;

  /**
   * Whether to address the backups bucket in the URL path instead of as a subdomain of the
   * endpoint
   *
   * default true
   */
  backupsPathStyle?: boolean;

  /**
   * The appsemble backup file to restore data from, e.g., appsemble_prod_backup_20250101.sql.gz
   *
   * @default undefined
   */
  restoreBackupFilename: string;

  /**
   * Client credentials used by the provision command.
   */
  clientCredentials: string;

  /**
   * The organization id to provision.
   */
  organizationId: string;

  /**
   * The organization role to grant to the bootstrap user.
   */
  organizationRole: string;

  /**
   * The organization subscription plan to provision.
   */
  organizationSubscription: string;

  /**
   * The bootstrap user email address.
   */
  userEmail: string;

  /**
   * The bootstrap user name.
   */
  userName: string;

  /**
   * The bootstrap user password.
   */
  userPassword: string;

  /**
   * The bootstrap user timezone.
   */
  userTimezone: string;

  /**
   * The default security contact email for reporting security vulnerabilities.
   *
   * @default 'security@appsemble.com'
   */
  securityEmail: string;
}

const defaults: Argv = {
  quiet: 0,
  verbose: 0,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  host: undefined,
  forceProtocolHttps: false,
  port: 9999,
  proxy: false,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  secret: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  aesSecret: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  appDomainStrategy: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  serviceName: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  servicePort: undefined,
  kubernetesServiceHost: 'kubernetes.default.svc',
  kubernetesServicePort: 443,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  ingressAnnotations: undefined,
  ingressClassName: 'nginx',
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  databaseHost: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  databasePort: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  databaseUser: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  databasePassword: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  databaseName: undefined,
  databaseSsl: false,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  databaseUrl: undefined,
  interval: 5,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  migrateTo: undefined,
  databaseBenchmark: false,
  slowQueryThreshold: 100,
  appDbCacheLimit: 200,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  valkeyHost: undefined,
  valkeyPort: 6379,
  valkeyUsername: 'default',
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  valkeyPassword: undefined,
  valkeyTls: false,
  appServingCacheTtl: 300,
  ssl: false,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  sslKey: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  sslCert: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  stripeApiSecretKey: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  stripeWebhookSecret: undefined,
  updateStripeResponses: false,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  smtpFrom: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  smtpHost: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  smtpPort: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  smtpUser: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  smtpPass: undefined,
  smtpSecure: false,
  appEmailLocked: false,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  postalSecret: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  imapHost: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  imapPort: undefined,
  imapSecure: false,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  imapUser: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  imapPass: undefined,
  imapCopyToSentFolder: false,
  enableAppEmailQuota: false,
  dailyAppEmailQuota: 10,
  enableAppEmailQuotaAlerts: false,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  sentryDsn: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  sentryEnvironment: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  githubClientId: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  githubClientSecret: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  gitlabClientId: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  gitlabClientSecret: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  googleClientId: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  googleClientSecret: undefined,
  organizationSsoIssuers: undefined,
  appLoginIssuer: undefined,
  appLoginClientId: undefined,
  appLoginClientSecret: undefined,
  appLoginName: undefined,
  appLoginIcon: undefined,
  appLoginScope: undefined,
  appLoginGroupClaim: undefined,
  appLoginLocked: false,
  disableRegistration: false,
  rejectBreachedPasswords: false,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  remote: null,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  adminApiSecret: undefined,
  scaleTo: 0,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  s3Host: undefined,
  s3Port: 9000,
  s3Secure: true,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  s3AccessKey: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  s3SecretKey: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  s3Bucket: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  s3AppBucketPrefix: undefined,
  s3Region: 'us-east-1',
  s3PathStyle: true,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  blockAssetsBaseUrl: undefined,
  dryRun: true,
  skipCustomDomains: false,
  backupsBucket: 'appsemble-backups-exampleenv',
  backupsFilename: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  backupsHost: undefined,
  backupsPort: 443,
  backupsSecure: true,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  backupsAccessKey: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  backupsSecretKey: undefined,
  backupsRegion: 'us-east-1',
  backupsPathStyle: true,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  restoreBackupFilename: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  clientCredentials: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  organizationId: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  organizationRole: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  organizationSubscription: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  userEmail: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  userName: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  userPassword: undefined,
  // @ts-expect-error 2322 undefined is not assignable to type (strictNullChecks)
  userTimezone: undefined,
  securityEmail: 'security@appsemble.com',
};

export const argv = { ...defaults };

/**
 * Reset argv using the specified options.
 *
 * Unspecified options will be reset to their default values.
 *
 * @param options The argument overrides to set.
 * @returns The argv instance.
 */
export function setArgv(options: Partial<Argv>): Argv {
  return Object.assign(argv, defaults, options);
}

/**
 * Update `only` provided argv properties.
 *
 * As opposed to `setArgv`, unspecified options will keep their current values.
 *
 * @param options The argument overrides to set.
 * @returns The argv instance.
 */
export function updateArgv(options: Partial<Argv>): Argv {
  return Object.assign(argv, options);
}
