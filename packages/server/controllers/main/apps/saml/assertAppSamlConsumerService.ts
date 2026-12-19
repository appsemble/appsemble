import { assertKoaCondition, getSSRFProtectedAgents, logger } from '@appsemble/node-utils';
import { type SAMLStatus } from '@appsemble/types';
import { wrapPem } from '@appsemble/utils';
import { DOMParser, type Document, type Element as XmlElement } from '@xmldom/xmldom';
import axios from 'axios';
import { subHours } from 'date-fns';
import { type Context } from 'koa';
import { Op } from 'sequelize';
import { type Promisable } from 'type-fest';
import { SignedXml } from 'xml-crypto';

import {
  App,
  type AppMember,
  type AppSamlAuthorization,
  getAppDB,
} from '../../../../models/index.js';
import { resolveInheritedAppSetting } from '../../../../utils/appSettings.js';
import { argv } from '../../../../utils/argv.js';
import { handleUniqueAppMemberEmailIndex, mayJoinApp } from '../../../../utils/auth.js';
import {
  hasLoginRoleMappings,
  resolveLoginRoleMappings,
  syncLoginRoleMappings,
} from '../../../../utils/loginRoleMappings.js';
import { createAppOAuth2AuthorizationCode } from '../../../../utils/oauth2.js';
import { NS } from '../../../../utils/saml.js';

const parser = new DOMParser();

export async function assertAppSamlConsumerService(ctx: Context): Promise<void> {
  const {
    pathParams: { appId, appSamlSecretId },
    request: {
      body: { RelayState, SAMLResponse },
    },
    user: authSubject,
  } = ctx;
  const prompt = (status: SAMLStatus, query?: Record<string, string>): void =>
    // Neither query is user input dependent nor the prompt function is called with the optional
    // query param
    // nosemgrep: nodejs_scan.javascript-redirect-rule-express_open_redirect
    ctx.redirect(`/saml/response/${status}${query ? `?${new URLSearchParams(query)}` : ''}`);

  if (RelayState !== argv.host) {
    return prompt('invalidrelaystate');
  }

  const app = await App.findByPk(appId, {
    attributes: ['definition', 'domain', 'id', 'path', 'OrganizationId', 'scimEnabled'],
  });

  assertKoaCondition(app != null, ctx, 404, 'App not found');
  assertKoaCondition(
    !(await resolveInheritedAppSetting('login', app.id))?.locked,
    ctx,
    403,
    'SAML login is disabled for this app',
  );

  const {
    AppMember,
    AppMemberAssignedRole,
    AppSamlAuthorization,
    AppSamlSecret,
    SamlLoginRequest,
  } = await getAppDB(appId);
  const appSamlSecret = await AppSamlSecret.findOne({
    attributes: [
      'entityId',
      'emailAttribute',
      'emailVerifiedAttribute',
      'groupAttribute',
      'idpCertificate',
      'nameAttribute',
      'objectIdAttribute',
      'roleMappings',
    ],
    where: { id: appSamlSecretId },
  });

  if (!appSamlSecret) {
    return prompt('invalidsecret');
  }

  const buf = Buffer.from(SAMLResponse, 'base64');
  const xml = buf.toString('utf8');
  logger.verbose(`SAML response XML: ${xml}`);
  const doc = parser.parseFromString(xml, 'application/xml');
  const x = (localName: string, namespace: NS, parent: Document | XmlElement = doc): XmlElement =>
    parent.getElementsByTagNameNS(namespace, localName)[0];

  const children = (
    parent: XmlElement | undefined,
    namespace: NS,
    localName: string,
  ): XmlElement[] =>
    Array.from(parent?.getElementsByTagNameNS(namespace, localName) ?? []).filter(
      (element) => element.parentNode === parent,
    );
  const isSuccessful = (response: XmlElement): boolean => {
    const [status] = children(response, NS.samlp, 'Status');
    const [statusCode] = children(status, NS.samlp, 'StatusCode');
    return statusCode?.getAttribute('Value') === 'urn:oasis:names:tc:SAML:2.0:status:Success';
  };

  const response = doc.documentElement;
  if (
    response?.namespaceURI !== NS.samlp ||
    response.localName !== 'Response' ||
    !isSuccessful(response)
  ) {
    return prompt('invalidstatuscode');
  }

  let { idpCertificate } = appSamlSecret;
  if (appSamlSecret.entityId) {
    try {
      const { data } = await axios.get<string>(
        appSamlSecret.entityId,
        await getSSRFProtectedAgents({ hostname: new URL(appSamlSecret.entityId).hostname }),
      );
      const metadata = parser.parseFromString(data, 'application/xml');
      const cert = x('X509Certificate', NS.ds, metadata)?.textContent;
      if (cert) {
        idpCertificate = wrapPem(cert, 'CERTIFICATE');
      }
    } catch {
      // Fall back to the secret IDP certificate
    }
  }

  const sig = new SignedXml({ publicCert: idpCertificate });
  let signedXml: string | undefined;
  try {
    sig.loadSignature(x('Signature', NS.ds));
    if (sig.checkSignature(xml)) {
      [signedXml] = sig.getSignedReferences();
    }
  } catch (error) {
    logger.warn(error);
  }
  if (!signedXml) {
    return prompt('badsignature');
  }

  // The user is read from the content that the signature covers.
  const signed = parser.parseFromString(signedXml, 'application/xml').documentElement;
  let assertion: XmlElement;
  if (signed?.namespaceURI === NS.samlp && signed.localName === 'Response') {
    if (!isSuccessful(signed)) {
      return prompt('invalidstatuscode');
    }
    const assertions = children(signed, NS.saml, 'Assertion');
    if (assertions.length !== 1) {
      return prompt('badsignature');
    }
    [assertion] = assertions;
  } else if (signed?.namespaceURI === NS.saml && signed.localName === 'Assertion') {
    assertion = signed;
  } else {
    return prompt('badsignature');
  }

  const [subject] = children(assertion, NS.saml, 'Subject');
  if (!subject) {
    return prompt('missingsubject');
  }

  const [nameIdElement] = children(subject, NS.saml, 'NameID');
  const nameId = nameIdElement?.textContent;
  if (!nameId) {
    return prompt('missingnameid');
  }

  const samlUrl = new URL(`/api/apps/${appId}/saml/${appSamlSecretId}`, argv.host);
  const isSamlUrl = (value: string | null, path: string): boolean =>
    URL.parse(value ?? '')?.href === `${samlUrl}/${path}`;
  const isCurrent = (element: XmlElement): boolean => {
    // Identity provider clocks may differ a few minutes from ours.
    const clockSkew = 5 * 60 * 1000;
    const now = Date.now();
    const notBefore = element.getAttribute('NotBefore');
    const notOnOrAfter = element.getAttribute('NotOnOrAfter');
    return (
      (notBefore == null || Date.parse(notBefore) - clockSkew <= now) &&
      (notOnOrAfter == null || now < Date.parse(notOnOrAfter) + clockSkew)
    );
  };

  if (signed.namespaceURI === NS.samlp && !isSamlUrl(signed.getAttribute('Destination'), 'acs')) {
    return prompt('invalidsecret');
  }

  const subjectConfirmation = children(subject, NS.saml, 'SubjectConfirmation').find(
    (element) => element.getAttribute('Method') === 'urn:oasis:names:tc:SAML:2.0:cm:bearer',
  );
  const [confirmation] = children(subjectConfirmation, NS.saml, 'SubjectConfirmationData');
  const loginId = confirmation?.getAttribute('InResponseTo');
  if (
    !loginId ||
    (signed.namespaceURI === NS.samlp && signed.getAttribute('InResponseTo') !== loginId) ||
    !children(assertion, NS.saml, 'AuthnStatement').length ||
    !confirmation.hasAttribute('NotOnOrAfter') ||
    !isCurrent(confirmation) ||
    !isSamlUrl(confirmation.getAttribute('Recipient'), 'acs')
  ) {
    return prompt('invalidsubjectconfirmation');
  }

  const [conditions] = children(assertion, NS.saml, 'Conditions');
  const audienceRestrictions = children(conditions, NS.saml, 'AudienceRestriction');
  if (
    !conditions ||
    !isCurrent(conditions) ||
    !audienceRestrictions.length ||
    !audienceRestrictions.every((restriction) =>
      children(restriction, NS.saml, 'Audience').some((audience) =>
        isSamlUrl(audience.textContent, 'metadata.xml'),
      ),
    )
  ) {
    return prompt('invalidconditions');
  }

  const loginRequest = await SamlLoginRequest.findOne({
    attributes: ['redirectUri', 'scope', 'state'],
    where: {
      id: loginId,
      AppSamlSecretId: appSamlSecretId,
      // The user has an hour to sign in at the identity provider.
      created: { [Op.gt]: subHours(new Date(), 1) },
    },
  });
  // A login request is answered once.
  if (!loginRequest || !(await SamlLoginRequest.destroy({ where: { id: loginId } }))) {
    return prompt('invalidsubjectconfirmation');
  }

  const authorization = await AppSamlAuthorization.findOne({
    where: { nameId, AppSamlSecretId: appSamlSecretId },
    include: [{ model: AppMember, attributes: ['id'] }],
  });

  const [attributeStatement] = children(assertion, NS.saml, 'AttributeStatement');
  const attributeElements = children(attributeStatement, NS.saml, 'Attribute');

  const getAttributeValues = (attributeName?: string): string[] => {
    if (!attributeName) {
      return [];
    }

    return attributeElements
      .filter((element) => element.getAttribute('Name')?.trim() === attributeName)
      .flatMap(
        (attribute) =>
          children(attribute, NS.saml, 'AttributeValue')
            .map((value) => value.textContent?.trim())
            .filter(Boolean) as string[],
      );
  };

  const getAttributeValue = (attributeName?: string): string | undefined =>
    getAttributeValues(attributeName)[0];

  // These have to be specified within the SAML secret configuration
  const email = getAttributeValue(appSamlSecret.emailAttribute)?.toLowerCase();
  const emailVerified =
    getAttributeValue(appSamlSecret.emailVerifiedAttribute)?.toLowerCase() === 'true';
  const name = getAttributeValue(appSamlSecret.nameAttribute);
  const objectId = getAttributeValue(appSamlSecret.objectIdAttribute);
  const groups = getAttributeValues(appSamlSecret.groupAttribute);
  const resolvedRoleMappings = resolveLoginRoleMappings(groups, appSamlSecret.roleMappings);
  const shouldSyncRoleMappings = hasLoginRoleMappings(appSamlSecret.roleMappings);

  function handleAuthorization(appMember?: AppMember): Promisable<AppSamlAuthorization> {
    return authorization
      ? authorization.update({
          email,
          emailVerified,
          ...(appMember ? { AppMemberId: appMember.id } : {}),
        })
      : AppSamlAuthorization.create({
          nameId,
          email,
          emailVerified,
          AppSamlSecretId: appSamlSecretId,
          AppMemberId: appMember?.id,
        });
  }

  let appMember: AppMember | null = null;
  const location = new URL(loginRequest.redirectUri);
  const denyNoRoleMatch = (): void => {
    location.searchParams.set('error', 'access_denied');
    location.searchParams.set('error_description', 'noRoleMatch');
    location.searchParams.set('state', loginRequest.state);
    ctx.redirect(String(location));
  };

  switch (true) {
    case app.scimEnabled:
      // If the app uses SCIM for user provisioning, it should be able to find a user based on
      // the "objectId" attribute in the secret.
      assertKoaCondition(
        objectId != null,
        ctx,
        400,
        'Could not retrieve ObjectID value from incoming secret. Is your app SAML secret configured correctly?.',
      );
      appMember = await AppMember.findOne({
        where: { scimExternalId: objectId },
        attributes: { exclude: ['picture'] },
      });
      break;

    default:
      appMember = authorization?.AppMember ?? null;
      if (shouldSyncRoleMappings && appMember && !resolvedRoleMappings.length) {
        await syncLoginRoleMappings(AppMemberAssignedRole, appMember, []);
        return denyNoRoleMatch();
      }

      if (!appMember && shouldSyncRoleMappings && !resolvedRoleMappings.length) {
        return denyNoRoleMatch();
      }

      if (appMember) {
        await handleAuthorization(appMember);
      } else {
        assertKoaCondition(
          await mayJoinApp(app, email, authSubject?.id, ctx),
          ctx,
          401,
          'User is not allowed to login due to the app’s security policy',
          { isAllowed: false },
        );
        const role = app.definition.security?.default?.role;
        try {
          appMember = await AppMember.create({
            ...(shouldSyncRoleMappings ? {} : { role }),
            email,
            name,
            timezone: '',
            emailVerified,
          });
          await handleAuthorization(appMember);
        } catch (error) {
          await handleUniqueAppMemberEmailIndex(
            ctx,
            error,
            // @ts-expect-error 2345 argument of type is not assignable to parameter of type
            // (strictNullChecks) - Severe
            email,
            emailVerified,
            async ({ logins, user }) => {
              const { AppSamlSecretId, nameId: id } = await handleAuthorization();
              const secret = `saml:${AppSamlSecretId}`;
              location.searchParams.set('externalId', id);
              location.searchParams.set('secret', secret);
              // @ts-expect-error 2345 argument of type is not assignable to parameter of type
              // (strictNullChecks) - Severe
              location.searchParams.set('email', email);
              location.searchParams.set('user', String(user));
              location.searchParams.set('logins', logins);
            },
          );
        }
      }
  }

  if (appMember && shouldSyncRoleMappings) {
    if (!resolvedRoleMappings.length) {
      await syncLoginRoleMappings(AppMemberAssignedRole, appMember, []);
      return denyNoRoleMatch();
    }

    await syncLoginRoleMappings(AppMemberAssignedRole, appMember, resolvedRoleMappings);
  }

  if (appMember) {
    const { code } = await createAppOAuth2AuthorizationCode(
      app,
      loginRequest.redirectUri,
      loginRequest.scope,
      appMember,
      ctx,
    );
    location.searchParams.set('code', code);
    location.searchParams.set('state', loginRequest.state);
  }
  ctx.redirect(String(location));
  ctx.body = `Redirecting to ${location}`;
}
