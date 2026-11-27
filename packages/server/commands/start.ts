import http from 'node:http';
import https from 'node:https';

import { initS3Client, logger, readFileOrString, version } from '@appsemble/node-utils';
import { api, asciiLogo } from '@appsemble/utils';
import { captureException } from '@sentry/node';
import { type Context } from 'koa';
import { type Configuration } from 'webpack';
import { type Argv } from 'yargs';

import { databaseBuilder } from './builder/database.js';
import { initDB } from '../models/index.js';
import { argv } from '../utils/argv.js';
import { createServer } from '../utils/createServer.js';
import { configureDNS } from '../utils/dns/index.js';
import { shutdown } from '../utils/shutdown.js';
import { handleDBError } from '../utils/sqlUtils.js';
import { initValkeyClient } from '../utils/valkey.js';

interface AdditionalArguments {
  webpackConfigs?: Configuration[];
}

export const PORT = 9999;
export const command = 'start';
export const description = 'Start the Appsemble server';

export function builder(yargs: Argv): Argv {
  return databaseBuilder(yargs)
    .option('google-client-id', {
      desc: 'The application key to be used for Google OAuth2.',
      implies: ['google-client-secret'],
    })
    .option('google-client-secret', {
      desc: 'The secret key to be used for Google OAuth2.',
      implies: ['google-client-id'],
    })
    .option('github-client-id', {
      desc: 'The application key to be used for GitHub OAuth2.',
      implies: 'github-client-secret',
    })
    .option('github-client-secret', {
      desc: 'The secret key to be used for GitHub OAuth2.',
      implies: 'github-client-id',
    })
    .option('gitlab-client-id', {
      desc: 'The application key to be used for GitLab OAuth2.',
      implies: ['gitlab-client-secret'],
    })
    .option('gitlab-client-secret', {
      desc: 'The secret key to be used for GitLab OAuth2.',
      implies: ['gitlab-client-id'],
    })
    .option('app-login-issuer', {
      desc: 'The OpenID Connect issuer through which apps log in unless their organization or the app sets another.',
      type: 'string',
      implies: ['app-login-client-id', 'app-login-client-secret', 'app-login-name'],
    })
    .option('app-login-client-id', {
      desc: 'The client ID of apps at the default app login provider.',
      type: 'string',
      implies: ['app-login-issuer'],
    })
    .option('app-login-client-secret', {
      desc: 'The client secret of apps at the default app login provider.',
      type: 'string',
      implies: ['app-login-issuer'],
    })
    .option('app-login-name', {
      desc: 'The login button label of the default app login provider.',
      type: 'string',
      implies: ['app-login-issuer'],
    })
    .option('app-login-icon', {
      desc: 'The login button icon of the default app login provider.',
      type: 'string',
    })
    .option('app-login-scope', {
      desc: 'The scope apps request from the default app login provider.',
      type: 'string',
    })
    .option('app-login-group-claim', {
      desc: 'The claim of the default app login provider which holds the groups of a user.',
      type: 'string',
    })
    .option('app-login-locked', {
      desc: 'Log in to all apps through the default app login provider, even apps whose organization or app has its own.',
      type: 'boolean',
      default: false,
    })
    .option('organization-sso-issuers', {
      desc: 'Comma separated OpenID Connect issuers which organization owners may configure for single sign-on in Studio.',
    })
    .option('stripe-api-secret-key', {
      desc: 'The API key for stripe.',
    })
    .option('stripe-webhook-secret', {
      desc: 'The stripe webhook secret',
    })
    .option('secret', {
      desc: 'Secret key used to sign JWTs and cookies',
      required: true,
    })
    .option('sentry-allowed-domains', {
      desc: 'Domains for apps where Sentry integration should be injected if Sentry is configured. Comma separated domains and wildcards are allowed.',
      default: '*',
    })
    .option('disable-registration', {
      desc: 'If specified, user registration will be disabled on the server',
      type: 'boolean',
      default: false,
    })
    .option('reject-breached-passwords', {
      desc: 'If specified, new passwords that appear in the Have I Been Pwned Pwned Passwords data set are rejected',
      type: 'boolean',
      default: false,
    })
    .option('app-domain-strategy', {
      desc: 'How to link app domain names to apps',
      choices: ['kubernetes-ingress'],
    })
    .option('ingress-class-name', {
      desc: 'The class name of the ingresses to create.',
      default: 'nginx',
    })
    .option('issuer', {
      desc: 'The name of the cert-manager issuer to use for apps.',
      conflicts: ['cluster-issuer'],
    })
    .option('cluster-issuer', {
      desc: 'The name of the cert-manager cluster issuer to use for apps.',
      conflicts: ['issuer'],
    })
    .option('ingress-annotations', {
      desc: 'A JSON string representing ingress annotations to add to created ingresses.',
      implies: ['service-name', 'service-port'],
    })
    .option('service-name', {
      desc: 'The name of the service to which the ingress should point if app-domain-strategy is set to kubernetes-ingress',
      implies: ['service-port'],
    })
    .option('service-port', {
      desc: 'The port of the service to which the ingress should point if app-domain-strategy is set to kubernetes-ingress',
      implies: ['service-name'],
    })
    .option('dns-provider', {
      desc: 'The provider which serves the DNS zone of the deployment.',
      choices: ['desec'],
      implies: ['dns-zone', 'dns-token', 'dns-targets'],
    })
    .option('dns-zone', {
      desc: 'The name of the DNS zone which contains the organization host names.',
    })
    .option('dns-token', {
      desc: 'The token used to authenticate with the API of the DNS provider.',
    })
    .option('dns-targets', {
      desc: 'The IP addresses the organization host names resolve to, comma separated.',
    })
    .option('host', {
      desc: 'The external host on which the server is available. This should include the protocol, hostname, and optionally port.',
      required: true,
    })
    .option('port', {
      desc: 'The port to use for the server. Default is 9999',
      default: 9999,
    })
    .option('remote', {
      desc: 'The remote that will be used for downloading unknown blocks. For example: https://appsemble.app',
    })
    .option('proxy', {
      desc: 'Trust proxy headers. This is used to detect the source IP for logging.',
      default: false,
    })
    .option('security-email', {
      desc: 'The default security contact email for reporting security vulnerabilities.',
      default: 'security@appsemble.com',
    })
    .option('valkey-host', {
      desc: 'The host of the Valkey server. If not specified, Valkey features will be disabled.',
    })
    .option('valkey-port', {
      desc: 'The port of the Valkey server.',
      type: 'number',
      default: 6379,
    })
    .option('valkey-username', {
      desc: 'The username to use when connecting to the Valkey server.',
      default: 'default',
    })
    .option('valkey-password', {
      desc: 'The password to use when connecting to the Valkey server.',
    })
    .option('valkey-tls', {
      desc: 'Whether to use TLS when connecting to the Valkey server.',
      type: 'boolean',
      default: false,
    });
}

export async function handler({ webpackConfigs }: AdditionalArguments = {}): Promise<void> {
  try {
    initDB({
      host: argv.databaseHost,
      port: argv.databasePort,
      username: argv.databaseUser,
      password: argv.databasePassword,
      database: argv.databaseName,
      ssl: argv.databaseSsl,
      uri: argv.databaseUrl,
    });
  } catch (error: unknown) {
    handleDBError(error as Error);
  }

  try {
    initS3Client({
      endPoint: argv.s3Host,
      port: argv.s3Port,
      useSSL: argv.s3Secure,
      accessKey: argv.s3AccessKey,
      secretKey: argv.s3SecretKey,
      region: argv.s3Region,
      pathStyle: argv.s3PathStyle,
      bucket: argv.s3Bucket,
    });
  } catch (error: unknown) {
    logger.warn(`S3Error: ${error}`);
    logger.warn('Features related to file uploads will not work correctly!');
  }

  await initValkeyClient({
    host: argv.valkeyHost,
    port: argv.valkeyPort,
    username: argv.valkeyUsername,
    password: argv.valkeyPassword,
    tls: argv.valkeyTls,
  });

  await configureDNS();

  const app = await createServer({ webpackConfigs });

  app.on('error', (err, ctx: Context) => {
    if (err.expose) {
      // It is thrown by `ctx.throw()` or `ctx.assert()`.
      return;
    }
    logger.error(err);
    captureException(err, {
      tags: {
        ip: ctx.ip,
        method: ctx.method,
        url: ctx.href,
        'User-Agent': ctx.headers['user-agent'],
      },
    });
  });

  const callback = app.callback();
  const httpServer = argv.ssl
    ? https.createServer(
        {
          key: await readFileOrString(argv.sslKey),
          cert: await readFileOrString(argv.sslCert),
        },
        callback,
      )
    : http.createServer(callback);

  httpServer.listen(argv.port || PORT, '::', () => {
    logger.info(asciiLogo);
    logger.info(api(version, argv).info.description);
  });

  process.once('SIGTERM', async () => {
    logger.info('Received SIGTERM, draining');
    try {
      await shutdown(httpServer);
    } catch (error) {
      logger.error(error as Error);
    } finally {
      // The process logs unhandled rejections rather than exiting on them, so a failed shutdown
      // would otherwise leave it running until the termination grace period kills it.
      process.exit();
    }
  });
}
