import { readFixture } from '@appsemble/node-utils';
import { DOMParser } from '@xmldom/xmldom';
import { type AxiosResponse } from 'axios';
import { request, setTestApp } from 'axios-test-instance';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedXml } from 'xml-crypto';
import { toXml } from 'xast-util-to-xml';
import { x as h } from 'xastscript';

import {
  App,
  type AppSamlSecret,
  DeploymentAppSetting,
  getAppDB,
  Organization,
} from '../../../../models/index.js';
import { type CreateSamlResponseOptions } from '../../../../types/index.js';
import { setArgv } from '../../../../utils/argv.js';
import { createServer } from '../../../../utils/createServer.js';
import { authorizeStudio, createTestUser } from '../../../../utils/test/authorization.js';
import { countConnections } from '../../../../utils/test/countConnections.js';

let app: App;
let secret: AppSamlSecret;
let idpCertificate: string;
let idpPrivateKey: string;

/**
 * Sign an element of a SAML response as the identity provider.
 *
 * @param xml The SAML response to sign.
 * @param element The local name of the element to sign.
 * @returns The signed SAML response.
 */
function sign(xml: string, element: string): string {
  const xpath = `//*[local-name(.)="${element}"]`;
  const signature = new SignedXml({
    canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
    privateKey: idpPrivateKey,
    publicCert: idpCertificate,
    signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
  });
  signature.addReference({
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    transforms: [
      'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
      'http://www.w3.org/2001/10/xml-exc-c14n#',
    ],
    xpath,
  });
  signature.computeSignature(xml, {
    location: { reference: `${xpath}/*[local-name(.)="Issuer"]`, action: 'after' },
  });
  return signature.getSignedXml();
}

/**
 * Create SAML response object for testing.
 *
 * @param options Options for the SAML response
 * @returns the base64 encoded SAML response object.
 */
function createSamlResponse({
  attributes = [{ name: 'foo', values: ['bar'] }],
  signedElement = 'Assertion',
  statusCode = 'urn:oasis:names:tc:SAML:2.0:status:Success',
  subject = { nameId: 'user@idp.example', loginId: 'id00000000-0000-0000-0000-000000000000' },
}: CreateSamlResponseOptions = {}): string {
  const attributeElements = attributes.map(({ name, values }) =>
    h(
      'saml:Attribute',
      { Name: name, NameFormat: 'urn:oasis:names:tc:SAML:2.0:attrname-format:basic' },
      values.map((value) => h('saml:AttributeValue', value)),
    ),
  );
  const tree = (
    <samlp:Response
      Destination="http://localhost:9999/api/apps/7/saml/1/acs"
      ID="_5190f0683c9e4b77a4e0a8ffd4d4a4dd"
      InResponseTo="id27748888-5253-48bf-8cf5-b65f793b7643"
      IssueInstant="2020-11-20T10:26:11.008603+00:00"
      Version="2.0"
      xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
    >
      <saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">
        http://localhost:8000/saml/metadata.xml
      </saml:Issuer>
      <samlp:Status>
        <samlp:StatusCode Value={statusCode} />
      </samlp:Status>
      <saml:Assertion
        ID="_2d1e69f46b0b4e569928a2a0861ff2a4"
        IssueInstant="2020-11-20T10:26:11.008603+00:00"
        Version="2.0"
        xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
      >
        <saml:Issuer>http://localhost:8000/saml/metadata.xml</saml:Issuer>
        {subject ? (
          <saml:Subject>
            {subject.nameId ? (
              <saml:NameID
                Format="urn:oasis:names:tc:SAML:2.0:nameid-format:email"
                SPNameQualifier="http://localhost:9999/api/apps/7/saml/1/metadata.xml"
              >
                {subject.nameId}
              </saml:NameID>
            ) : null}
            {subject.loginId ? (
              <saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">
                <saml:SubjectConfirmationData
                  InResponseTo={subject.loginId}
                  NotOnOrAfter="2020-11-20T10:41:11.008603+00:00"
                  Recipient="http://localhost:9999/api/apps/7/saml/1/acs"
                />
              </saml:SubjectConfirmation>
            ) : null}
          </saml:Subject>
        ) : null}
        <saml:Conditions
          NotBefore="2020-11-20T10:23:11.008603+00:00"
          NotOnOrAfter="2020-11-20T10:41:11.008603+00:00"
        >
          <saml:AudienceRestriction>
            <saml:Audience>http://localhost:9999/api/apps/7/saml/1/metadata.xml</saml:Audience>
          </saml:AudienceRestriction>
        </saml:Conditions>
        <saml:AuthnStatement AuthnInstant="2020-11-20T10:26:11.008603+00:00">
          <saml:AuthnContext>
            <saml:AuthnContextClassRef>
              urn:oasis:names:tc:SAML:2.0:ac:classes:Password
            </saml:AuthnContextClassRef>
          </saml:AuthnContext>
        </saml:AuthnStatement>
        <saml:AttributeStatement>{attributeElements}</saml:AttributeStatement>
      </saml:Assertion>
    </samlp:Response>
  );
  const xml = sign(toXml(tree), signedElement);
  const buf = Buffer.from(xml);
  return buf.toString('base64');
}

describe('assertAppSamlConsumerService', () => {
  beforeAll(async () => {
    vi.useFakeTimers();
    setArgv({ host: 'http://localhost', secret: 'test' });
    const server = await createServer();
    await setTestApp(server);
  });

  beforeEach(async () => {
    // https://github.com/vitest-dev/vitest/issues/1154#issuecomment-1138717832
    vi.clearAllTimers();
    vi.setSystemTime(0);
    await createTestUser();
    const organization = await Organization.create({
      id: 'testorganization',
      name: 'Test Organization',
    });
    app = await App.create({
      OrganizationId: organization.id,
      vapidPublicKey: '',
      vapidPrivateKey: '',
      definition: {
        security: {
          default: {
            role: 'Test',
            policy: 'everyone',
          },
          roles: { Editor: {}, Manager: {}, Test: {} },
        },
      },
      path: 'test-app',
    });
    const { AppSamlSecret } = await getAppDB(app.id);
    idpCertificate = await readFixture('saml/sp-certificate.pem', 'utf8');
    idpPrivateKey = await readFixture('saml/sp-private-key.pem', 'utf8');
    secret = await AppSamlSecret.create({
      entityId: 'https://example.com/saml/metadata.xml',
      ssoUrl: 'https://example.com/saml/login',
      idpCertificate,
      icon: '',
      name: '',
      spCertificate: await readFixture('saml/sp-certificate.pem', 'utf8'),
      spPrivateKey: await readFixture('saml/sp-private-key.pem', 'utf8'),
      spPublicKey: await readFixture('saml/sp-public-key.pem', 'utf8'),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  // eslint-disable-next-line vitest/no-disabled-tests
  it.skip('should authorize new app member and redirect with valid code', async () => {
    const response = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse({ statusCode: 'Any invalid string' }),
        RelayState: 'http://localhost',
      }),
    );

    expect(response).toMatchObject({
      status: 302,
      data: 'Redirecting to <a href="/saml/response/invalidstatuscode">/saml/response/invalidstatuscode</a>.',
    });
  });

  // eslint-disable-next-line vitest/no-disabled-tests
  it.skip('should reuse existing authorization', async () => {
    const response = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse({ statusCode: 'Any invalid string' }),
        RelayState: 'http://localhost',
      }),
    );

    expect(response).toMatchObject({
      status: 302,
      data: 'Redirecting to <a href="/saml/response/invalidstatuscode">/saml/response/invalidstatuscode</a>.',
    });
  });

  // eslint-disable-next-line vitest/no-disabled-tests
  it.skip('should handle conflicts', async () => {
    const response = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse({ statusCode: 'Any invalid string' }),
        RelayState: 'http://localhost',
      }),
    );

    expect(response).toMatchObject({
      status: 302,
      data: 'Redirecting to <a href="/saml/response/invalidstatuscode">/saml/response/invalidstatuscode</a>.',
    });
  });

  it('should handle an invalid relay state', async () => {
    const response = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse(),
        RelayState: 'http://invalid.example',
      }),
    );

    expect(response).toMatchObject({
      status: 302,
      data: 'Redirecting to /saml/response/invalidrelaystate.',
    });
  });

  it('should handle if no secret can be found', async () => {
    const response = await request.post(
      `/api/apps/${app.id}/saml/93/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse(),
        RelayState: 'http://localhost',
      }),
    );

    expect(response).toMatchObject({
      status: 302,
      data: 'Redirecting to /saml/response/invalidsecret.',
    });
  });

  it('should handle an invalid status code', async () => {
    authorizeStudio();
    const response = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse({ statusCode: 'Any invalid string' }),
        RelayState: 'http://localhost',
      }),
    );

    expect(response).toMatchObject({
      status: 302,
      data: 'Redirecting to /saml/response/invalidstatuscode.',
    });
  });

  it('should not fetch IdP metadata from a private address', async () => {
    vi.stubEnv('VITEST_CONF_ALLOW_PRIVATE_IP_PROXY', '');
    const target = await countConnections();
    await secret.update({ entityId: `http://127.0.0.1:${target.port}/metadata.xml` });

    const response = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse(),
        RelayState: 'http://localhost',
      }),
    );

    expect(response).toMatchObject({
      status: 302,
      data: 'Redirecting to /saml/response/invalidsubjectconfirmation.',
    });
    expect(target.connections).toBe(0);
  });

  it('should synchronize app member roles from mapped SAML groups', async () => {
    const { AppMember, OAuth2AuthorizationCode, SamlLoginRequest } = await getAppDB(app.id);
    const firstLoginId = 'id27748888-5253-48bf-8cf5-b65f793b7643';
    const secondLoginId = 'id37748888-5253-48bf-8cf5-b65f793b7643';

    await secret.update({
      emailAttribute: 'email',
      emailVerifiedAttribute: 'emailVerified',
      entityId: '',
      groupAttribute: 'memberOf',
      nameAttribute: 'name',
      roleMappings: [
        { group: '/Managers', role: 'Manager' },
        { group: '/Editors', role: 'Editor' },
      ],
    });

    await SamlLoginRequest.create({
      id: firstLoginId,
      AppSamlSecretId: secret.id,
      redirectUri: 'http://test-app.testorganization.localhost',
      scope: 'resources:manage',
      state: 'first-state',
      timezone: 'Europe/Amsterdam',
    });

    const response = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse({
          attributes: [
            { name: 'email', values: ['mapped@example.com'] },
            { name: 'emailVerified', values: ['true'] },
            { name: 'memberOf', values: ['/Managers', '/Editors'] },
            { name: 'name', values: ['Mapped User'] },
          ],
          subject: { nameId: 'mapped-user', loginId: firstLoginId },
        }),
        RelayState: 'http://localhost',
      }),
    );

    expect(response.status).toBe(302);

    const redirect = new URL(response.headers.location);
    const auth = (await OAuth2AuthorizationCode.findOne({
      where: { code: redirect.searchParams.get('code') },
    }))!;
    const member = await AppMember.findByPk(auth.AppMemberId);

    expect(member?.roles).toStrictEqual(['Editor', 'Manager']);

    await SamlLoginRequest.create({
      id: secondLoginId,
      AppSamlSecretId: secret.id,
      redirectUri: 'http://test-app.testorganization.localhost',
      scope: 'resources:manage',
      state: 'second-state',
      timezone: 'Europe/Amsterdam',
    });

    const updatedResponse = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse({
          attributes: [
            { name: 'email', values: ['mapped@example.com'] },
            { name: 'emailVerified', values: ['true'] },
            { name: 'memberOf', values: ['/Editors'] },
            { name: 'name', values: ['Mapped User'] },
          ],
          subject: { nameId: 'mapped-user', loginId: secondLoginId },
        }),
        RelayState: 'http://localhost',
      }),
    );

    expect(updatedResponse.status).toBe(302);

    await member?.reload();
    expect(member?.roles).toStrictEqual(['Editor']);

    const thirdLoginId = 'id47748888-5253-48bf-8cf5-b65f793b7643';
    await SamlLoginRequest.create({
      id: thirdLoginId,
      AppSamlSecretId: secret.id,
      redirectUri: 'http://test-app.testorganization.localhost',
      scope: 'resources:manage',
      state: 'third-state',
      timezone: 'Europe/Amsterdam',
    });

    const unmappedResponse = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse({
          attributes: [
            { name: 'email', values: ['mapped@example.com'] },
            { name: 'emailVerified', values: ['true'] },
            { name: 'memberOf', values: ['/Other'] },
            { name: 'name', values: ['Mapped User'] },
          ],
          subject: { nameId: 'mapped-user', loginId: thirdLoginId },
        }),
        RelayState: 'http://localhost',
      }),
    );

    expect(unmappedResponse).toMatchObject({
      status: 302,
      headers: {
        location:
          'http://test-app.testorganization.localhost/?error=access_denied&error_description=noRoleMatch&state=third-state',
      },
    });

    await member?.reload();
    expect(member?.roles).toStrictEqual([]);
  });

  /**
   * Post a SAML response for `saml-user` to an invite-only app.
   *
   * @returns The response of the assertion consumer service.
   */
  async function loginToInviteOnlyApp(): Promise<AxiosResponse> {
    const { SamlLoginRequest } = await getAppDB(app.id);
    const loginId = 'id57748888-5253-48bf-8cf5-b65f793b7643';
    await app.update({
      definition: {
        security: { default: { role: 'Test', policy: 'invite' }, roles: { Test: {} } },
      },
    });
    await secret.update({ emailAttribute: 'email', entityId: '' });
    await SamlLoginRequest.create({
      id: loginId,
      AppSamlSecretId: secret.id,
      redirectUri: 'http://test-app.testorganization.localhost',
      scope: 'resources:manage',
      state: 'invite-state',
      timezone: 'Europe/Amsterdam',
    });
    return request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse({
          attributes: [{ name: 'email', values: ['saml@example.com'] }],
          subject: { nameId: 'saml-user', loginId },
        }),
        RelayState: 'http://localhost',
      }),
    );
  }

  it('should log in a member of an invite-only app who logged in through SAML before', async () => {
    const { AppMember, AppSamlAuthorization, OAuth2AuthorizationCode } = await getAppDB(app.id);
    const member = await AppMember.create({ email: 'saml@example.com', role: 'Test' });
    await AppSamlAuthorization.create({
      nameId: 'saml-user',
      email: 'saml@example.com',
      emailVerified: false,
      AppSamlSecretId: secret.id,
      AppMemberId: member.id,
    });

    const response = await loginToInviteOnlyApp();

    expect(response.status).toBe(302);
    const code = new URL(response.headers.location).searchParams.get('code');
    expect(await OAuth2AuthorizationCode.findOne({ where: { code } })).toMatchObject({
      AppMemberId: member.id,
    });
  });

  it('should refuse a new user of an invite-only app', async () => {
    const response = await loginToInviteOnlyApp();

    expect(response.status).toBe(401);
    const { AppMember } = await getAppDB(app.id);
    expect(await AppMember.count()).toBe(0);
  });

  it('should refuse a SAML login on an app with a locked login provider', async () => {
    const { AppMember, SamlLoginRequest } = await getAppDB(app.id);
    const loginId = 'id47748888-5253-48bf-8cf5-b65f793b7643';
    await secret.update({ emailAttribute: 'email', entityId: '' });
    await SamlLoginRequest.create({
      id: loginId,
      AppSamlSecretId: secret.id,
      redirectUri: 'http://test-app.testorganization.localhost',
      scope: 'resources:manage',
      state: 'locked-state',
      timezone: 'Europe/Amsterdam',
    });
    await DeploymentAppSetting.create({
      OrganizationId: 'testorganization',
      group: 'login',
      value: {
        issuer: 'https://login.example.com/realms/apps',
        clientId: 'apps',
        name: 'Example account',
      },
      locked: true,
    });

    const response = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse({
          attributes: [{ name: 'email', values: ['saml@example.com'] }],
          subject: { nameId: 'saml-user', loginId },
        }),
        RelayState: 'http://localhost',
      }),
    );

    expect(response.status).toBe(403);
    expect(await AppMember.count()).toBe(0);
  });

  it('should redirect mapped SAML login if no external group matches', async () => {
    const { AppMember, SamlLoginRequest } = await getAppDB(app.id);
    const loginId = 'id27748888-5253-48bf-8cf5-b65f793b7643';

    await secret.update({
      emailAttribute: 'email',
      emailVerifiedAttribute: 'emailVerified',
      entityId: '',
      groupAttribute: 'memberOf',
      nameAttribute: 'name',
      roleMappings: [{ group: '/Managers', role: 'Manager' }],
    });

    await SamlLoginRequest.create({
      id: loginId,
      AppSamlSecretId: secret.id,
      redirectUri: 'http://test-app.testorganization.localhost',
      scope: 'resources:manage',
      state: 'secret-state',
      timezone: 'Europe/Amsterdam',
    });

    const response = await request.post(
      `/api/apps/${app.id}/saml/${secret.id}/acs`,
      new URLSearchParams({
        SAMLResponse: createSamlResponse({
          attributes: [
            { name: 'email', values: ['unmapped@example.com'] },
            { name: 'emailVerified', values: ['true'] },
            { name: 'memberOf', values: ['/Other'] },
            { name: 'name', values: ['Unmapped User'] },
          ],
          subject: { nameId: 'unmapped-user', loginId },
        }),
        RelayState: 'http://localhost',
      }),
    );

    expect(response).toMatchObject({
      status: 302,
      headers: {
        location:
          'http://test-app.testorganization.localhost/?error=access_denied&error_description=noRoleMatch&state=secret-state',
      },
    });
    expect(await AppMember.count()).toBe(0);
  });

  describe('signature', () => {
    const loginId = 'id27748888-5253-48bf-8cf5-b65f793b7643';

    beforeEach(async () => {
      const { SamlLoginRequest } = await getAppDB(app.id);
      await secret.update({ emailAttribute: 'email', entityId: '' });
      await SamlLoginRequest.create({
        id: loginId,
        AppSamlSecretId: secret.id,
        redirectUri: 'http://test-app.testorganization.localhost',
        scope: 'resources:manage',
        state: 'signature-state',
        timezone: 'Europe/Amsterdam',
      });
    });

    function createXml(email: string, signedElement?: 'Assertion' | 'Response'): string {
      const samlResponse = createSamlResponse({
        attributes: [{ name: 'email', values: [email] }],
        signedElement,
        subject: { nameId: email, loginId },
      });
      return Buffer.from(samlResponse, 'base64').toString();
    }

    function login(xml: string): Promise<AxiosResponse> {
      return request.post(
        `/api/apps/${app.id}/saml/${secret.id}/acs`,
        new URLSearchParams({
          SAMLResponse: Buffer.from(xml).toString('base64'),
          RelayState: 'http://localhost',
        }),
      );
    }

    async function getMemberEmails(): Promise<string[]> {
      const { AppMember } = await getAppDB(app.id);
      return (await AppMember.findAll()).map(({ email }) => email);
    }

    function removeSignature(xml: string): string {
      return xml.replace(/<Signature.*<\/Signature>/s, '');
    }

    it.each(['Assertion', 'Response'] as const)('should accept a signed %s', async (element) => {
      const response = await login(createXml('user@example.com', element));

      expect(new URL(response.headers.location).searchParams.has('code')).toBe(true);
      expect(await getMemberEmails()).toStrictEqual(['user@example.com']);
    });

    it.each([
      ['without a signature', removeSignature],
      [
        'with content changed after signing',
        (xml: string) => xml.replaceAll('user@example.com', 'other@example.com'),
      ],
      [
        'with a changed digest',
        (xml: string) =>
          xml.replace(/(?<=<DigestValue>)[^<]+/, Buffer.alloc(32).toString('base64')),
      ],
    ])('should refuse a response %s', async (description, change) => {
      const response = await login(change(createXml('user@example.com')));

      expect(response.headers.location).toBe('/saml/response/badsignature');
      expect(await getMemberEmails()).toStrictEqual([]);
    });

    it('should refuse a response signed with another certificate than the configured one', async () => {
      await secret.update({
        idpCertificate: await readFixture('saml/idp-certificate.pem', 'utf8'),
      });

      const response = await login(createXml('user@example.com'));

      expect(response.headers.location).toBe('/saml/response/badsignature');
      expect(await getMemberEmails()).toStrictEqual([]);
    });

    it('should refuse a signed response containing multiple assertions', async () => {
      const first = removeSignature(createXml('alice@example.com'));
      const [second] = /<saml:Assertion.*<\/saml:Assertion>/s.exec(
        removeSignature(createXml('bob@example.com')),
      )!;
      const xml = first
        .replace(/<saml:AttributeStatement>.*<\/saml:AttributeStatement>/s, '')
        .replace('</saml:Assertion>', `</saml:Assertion>${second.replace('ID="', 'ID="second')}`);

      const response = await login(sign(xml, 'Response'));

      expect(response.headers.location).toBe('/saml/response/badsignature');
      expect(await getMemberEmails()).toStrictEqual([]);
    });

    it('should ignore attributes from assertions in the advice of the login assertion', async () => {
      const first = removeSignature(createXml('alice@example.com'));
      const [second] = /<saml:Assertion.*<\/saml:Assertion>/s.exec(
        removeSignature(createXml('bob@example.com')),
      )!;
      const xml = first.replace(
        '<saml:AuthnStatement',
        `<saml:Advice>${second.replace('ID="', 'ID="advice')}</saml:Advice><saml:AuthnStatement`,
      );

      const response = await login(sign(xml, 'Response'));

      expect(new URL(response.headers.location).searchParams.has('code')).toBe(true);
      expect(await getMemberEmails()).toStrictEqual(['alice@example.com']);
    });

    it('should refuse a signed failure response surrounded by an unsigned success response', async () => {
      const signed = sign(
        removeSignature(createXml('user@example.com')).replace(
          'status:Success',
          'status:Requester',
        ),
        'Response',
      );
      const xml = removeSignature(createXml('user@example.com'))
        .replace(/<saml:Assertion.*<\/saml:Assertion>/s, signed)
        .replace('ID="', 'ID="outer');

      const response = await login(xml);

      expect(response.headers.location).toBe('/saml/response/invalidstatuscode');
      expect(await getMemberEmails()).toStrictEqual([]);
    });

    it('should refuse a response without a status', async () => {
      const doc = new DOMParser().parseFromString(createXml('user@example.com'), 'application/xml');
      const status = doc.getElementsByTagNameNS(
        'urn:oasis:names:tc:SAML:2.0:protocol',
        'Status',
      )[0];
      // eslint-disable-next-line unicorn/prefer-dom-node-remove
      status.parentNode!.removeChild(status);
      const response = await login(String(doc));

      expect(response.headers.location).toBe('/saml/response/invalidstatuscode');
    });

    it.each(['Assertion', 'Response'] as const)(
      'should read the user from the signed %s',
      async (element) => {
        const [unsigned] = /<saml:Assertion.*<\/saml:Assertion>/s.exec(
          removeSignature(createXml('other@example.com')),
        )!;
        const signed = createXml('user@example.com', element);
        const [signedElement] =
          element === 'Response' ? [signed] : /<saml:Assertion.*<\/saml:Assertion>/s.exec(signed)!;

        await login(
          createXml('user@example.com')
            .replace(
              /<saml:Assertion.*<\/saml:Assertion>/s,
              unsigned.replace('ID="', 'ID="unsigned') + signedElement,
            )
            .replace('ID="', 'ID="outer'),
        );

        expect(await getMemberEmails()).toStrictEqual(['user@example.com']);
      },
    );
  });
});
