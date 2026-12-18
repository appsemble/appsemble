import { authenticate } from '@appsemble/node-utils';
import { authorizeClientCredentials } from '@appsemble/server';
import { type AxiosTestInstance } from 'axios-test-instance';
import { hash } from 'bcrypt';

export async function createClientCredentials(scopes: string): Promise<string> {
  const OAuth2AuthorizationCode = await authorizeClientCredentials(scopes);
  const { id, secret } = OAuth2AuthorizationCode;
  await OAuth2AuthorizationCode.update({ secret: await hash(secret, 10) });
  return `${id}:${secret}`;
}

export async function authorizeCLI(scopes: string, testingApp: AxiosTestInstance): Promise<string> {
  const clientCredentials = await createClientCredentials(scopes);
  await authenticate(testingApp.defaults.baseURL!, scopes, clientCredentials);
  return clientCredentials;
}
