import { AppsembleError, logger } from '@appsemble/node-utils';
import { type TokenResponse } from '@appsemble/types';
import { select } from '@inquirer/prompts';
import axios, { type AxiosHeaders } from 'axios';

export const CREDENTIALS_ENV_VAR = 'APPSEMBLE_CLIENT_CREDENTIALS';

interface AccessToken {
  accessToken: string;

  /**
   * The time in milliseconds since the epoch after which a new access token is requested.
   */
  renewAt: number;
}

/**
 * The client credentials, scope and access token of the login to each remote URL.
 */
const logins = new Map<string, AccessToken & { credentials: string; scope: string }>();

export function getService(remote: string): string {
  return `appsemble://${new URL(remote).host}`;
}

export interface Keyring {
  findCredentials: (service: string) => Promise<{ account: string; password: string }[]>;
  setPassword: (service: string, account: string, password: string) => Promise<void>;
  deletePassword: (service: string, account: string) => Promise<void>;
}

async function importKeyring(): Promise<typeof import('@napi-rs/keyring')> {
  try {
    return await import('@napi-rs/keyring');
  } catch {
    throw new AppsembleError(
      'Couldn’t access the system keyring. Reinstall @appsemble/cli, or pass --client-credentials on the command line.',
    );
  }
}

export async function getKeyring(): Promise<Keyring> {
  const { AsyncEntry, findCredentialsAsync } = await importKeyring();
  return {
    findCredentials: (service) => findCredentialsAsync(service),
    setPassword: (service, account, password) =>
      new AsyncEntry(service, account).setPassword(password),
    async deletePassword(service, account) {
      await new AsyncEntry(service, account).deletePassword();
    },
  };
}

async function getClientCredentials(remote: string, inputCredentials?: string): Promise<string> {
  if (inputCredentials) {
    return inputCredentials;
  }

  const envCredentials = process.env[CREDENTIALS_ENV_VAR];
  if (envCredentials) {
    logger.info(`Detected client credentials from ${CREDENTIALS_ENV_VAR} environment variable`);
    return envCredentials;
  }

  const { findCredentials } = await getKeyring();
  const choices = await findCredentials(getService(remote));
  if (choices.length === 0) {
    throw new AppsembleError(
      `No client credentials found. Register them using:\n\nappsemble login --remote ${remote}`,
    );
  }
  let choice;
  if (choices.length === 1) {
    [choice] = choices;
  } else {
    choice = await select({
      message: 'Select client id to use',
      choices: choices.map((value) => ({ name: value.account, value })),
    });
  }
  return `${choice.account}:${choice.password}`;
}

async function requestAccessToken(
  remote: string,
  credentials: string,
  scope: string,
): Promise<AccessToken> {
  const { data } = await axios.post<TokenResponse>(
    '/auth/oauth2/token',
    new URLSearchParams({ grant_type: 'client_credentials', scope }),
    {
      headers: { authorization: `Basic ${Buffer.from(credentials).toString('base64')}` },
      baseURL: remote,
    },
  );
  return {
    accessToken: data.access_token,
    // Halfway its lifetime leaves a margin for a request that takes a while to reach the server.
    renewAt: Date.now() + (data.expires_in! * 1000) / 2,
  };
}

/**
 * Login to the server using OAuth2 client credentials.
 *
 * Requests to the remote carry the access token of the latest login. A login with the same client
 * credentials and scope is reused, any other login replaces it. The access token is renewed halfway
 * its lifetime, so commands that run longer than its lifetime stay logged in.
 *
 * @param remote Host to fetch token from.
 * @param scope The OAuth2 scope to request. This may be space separated to request
 *   multiple scopes.
 * @param inputCredentials Client credentials passed from the command line.
 */
export async function authenticate(
  remote: string,
  scope: string,
  inputCredentials?: string,
): Promise<void> {
  const credentials = await getClientCredentials(remote, inputCredentials);
  const login = logins.get(remote);
  if (login?.credentials === credentials && login.scope === scope) {
    logger.verbose(`Already logged in to ${remote}`);
    return;
  }
  logger.verbose(`Logging in to ${remote}`);
  const accessToken = await requestAccessToken(remote, credentials, scope);
  if (!login) {
    axios.interceptors.request.use(async (config) => {
      const headers = config.headers as AxiosHeaders;
      // A request that brings its own authorization, such as a login, keeps it.
      if (config.baseURL !== remote || headers.has('authorization')) {
        return config;
      }
      const current = logins.get(remote)!;
      if (Date.now() >= current.renewAt) {
        logger.verbose(`Renewing the access token for ${remote}`);
        Object.assign(
          current,
          await requestAccessToken(remote, current.credentials, current.scope),
        );
      }
      headers.set('authorization', `Bearer ${current.accessToken}`);
      return config;
    });
  }
  logins.set(remote, { ...accessToken, credentials, scope });
  logger.info(`Logged in to ${remote} successfully`);
  logger.verbose(`Login scope: ${scope}`);
}
