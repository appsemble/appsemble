import { assignAppMemberProperties } from '@appsemble/lang-sdk';
import { type AppMemberInfo } from '@appsemble/types';
import { timezone } from '@appsemble/web-utils';
import axios from 'axios';

import { type ActionCreator } from './index.js';
import { ActionOwnerAbortError, continueAs, getChainOwner } from '../makeActions.js';
import { apiUrl, appId } from '../settings.js';
import { getTotpChallenge } from '../totp.js';

export const appMemberRegister: ActionCreator<'app.member.register'> = ({
  definition,
  getAppMemberInfo,
  params,
  passwordLogin,
  refetchDemoAppMembers,
  remap,
}) => [
  async (data, context) => {
    const appMemberInfo = getAppMemberInfo();

    if (appMemberInfo?.sub) {
      // App member is already logged in, do nothing.
      return data;
    }

    const email = remap(definition.email, data);
    const password = remap(definition.password, data);
    const name = remap(definition.name, data);
    const phoneNumber = remap(definition.phoneNumber ?? null, data);
    const picture = remap(definition.picture ?? null, data);
    const properties = remap(definition.properties ?? null, data);
    const login = remap(definition.login ?? null, data) ?? true;

    const formData = new FormData();
    formData.append('email', email);
    formData.append('password', password);
    // @ts-expect-error 2769 No overload matches this call (strictNullChecks)
    formData.append('locale', params.lang);
    formData.append('timezone', timezone);
    if (phoneNumber) {
      formData.append('phoneNumber', phoneNumber);
    }

    if (name) {
      formData.append('name', name);
    }

    if (picture && picture instanceof File) {
      formData.append('picture', picture);
    }

    assignAppMemberProperties(properties, formData);

    try {
      // The response creates a session too. Without credentials, its cookie doesn't replace that of
      // someone else who signs in in another tab. The login below creates the session of this app.
      await axios.post(`${apiUrl}/api/apps/${appId}/auth/email/register`, formData, {
        withCredentials: false,
      });
    } catch (error: unknown) {
      // On apps which require TOTP the account is created without a session. Logging in below
      // raises the same challenge, which is where it’s handled.
      if (!getTotpChallenge(error)) {
        throw error;
      }
    }

    if (login) {
      // Someone else may have signed in in another tab while the account was created.
      if (getChainOwner(context)?.isActive === false) {
        throw new ActionOwnerAbortError();
      }
      continueAs(context, await passwordLogin({ username: email, password }));
    }

    await refetchDemoAppMembers();
    return data;
  },
];

export const appMemberInvite: ActionCreator<'app.member.invite'> = ({
  definition,
  getAppMemberInfo,
  remap,
}) => [
  async (data) => {
    const appMemberInfo = getAppMemberInfo();

    if (!appMemberInfo?.sub) {
      // App member is not logged in, do nothing.
      return data;
    }

    const email = remap(definition.email, data);
    const mappedRoles = remap(definition.roles, data);
    const roles = Array.isArray(mappedRoles) ? mappedRoles : mappedRoles ? [mappedRoles] : [];

    await axios.post(`${apiUrl}/api/apps/${appId}/invites`, [{ email, roles }]);

    return data;
  },
];

export const appMemberLogin: ActionCreator<'app.member.login'> = ({
  definition,
  getAppMemberInfo,
  passwordLogin,
  refetchDemoAppMembers,
  remap,
}) => [
  async (data, context) => {
    const appMemberInfo = getAppMemberInfo();

    if (appMemberInfo?.sub) {
      // App member is already logged in, do nothing.
      return data;
    }

    const email = remap(definition.email, data);
    const password = remap(definition.password, data);

    continueAs(context, await passwordLogin({ username: email, password }));
    await refetchDemoAppMembers();
    return data;
  },
];

export const appMemberLogout: ActionCreator<'app.member.logout'> = ({ passwordLogout }) => [
  async (data, context) => {
    continueAs(context, await passwordLogout());
  },
];

export const appMemberQuery: ActionCreator<'app.member.query'> = ({
  definition,
  getAppMemberInfo,
  getAppMemberSelectedGroup,
  remap,
}) => [
  async (data) => {
    const appMemberInfo = getAppMemberInfo();

    if (!appMemberInfo?.sub) {
      // App member is not logged in, do nothing.
      return data;
    }

    const roles = remap(definition.roles ?? null, data);
    const selectedGroupId = getAppMemberSelectedGroup()?.id;
    const url = `${apiUrl}/api/apps/${appId}/${appMemberInfo.demo ? 'demo-' : ''}members?roles=${roles || []}${selectedGroupId ? `&selectedGroupId=${selectedGroupId}` : ''}`;
    const query = remap(definition.query ?? null, data);

    const { data: response } = await axios.get<AppMemberInfo[]>(url, {
      params: query,
    });

    return response;
  },
];

export const appMemberCurrentPatch: ActionCreator<'app.member.current.patch'> = ({
  definition,
  getAppMemberInfo,
  refetchDemoAppMembers,
  remap,
  setAppMemberInfo,
}) => [
  async (data) => {
    const appMemberInfo = getAppMemberInfo();

    if (!appMemberInfo?.sub) {
      // App member is not logged in, do nothing.
      return data;
    }

    const name = remap(definition.name ?? null, data);
    const properties = remap(definition.properties ?? null, data);
    const picture = remap(definition.picture ?? null, data);
    const phoneNumber = remap(definition.phoneNumber ?? null, data);

    const formData = new FormData();

    if (name) {
      formData.append('name', name);
    }

    if (picture && picture instanceof File) {
      formData.append('picture', picture);
    }

    if (phoneNumber) {
      formData.append('phoneNumber', phoneNumber);
    }

    assignAppMemberProperties(properties, formData);

    await axios.patch(`${apiUrl}/api/apps/${appId}/members/current`, formData);

    const { data: patchedAppMemberInfo } = await axios.get<AppMemberInfo>(
      `${apiUrl}/api/apps/${appId}/members/current`,
    );

    setAppMemberInfo(patchedAppMemberInfo);

    await refetchDemoAppMembers();

    return patchedAppMemberInfo;
  },
];

export const appMemberRoleUpdate: ActionCreator<'app.member.role.update'> = ({
  definition,
  getAppMemberInfo,
  refetchDemoAppMembers,
  remap,
}) => [
  async (data) => {
    const appMemberInfo = getAppMemberInfo();

    if (!appMemberInfo?.sub) {
      // App member is not logged in, do nothing.
      return data;
    }

    const sub = remap(definition.sub, data);
    const mappedRoles = definition.roles
      ? remap(definition.roles, data)
      : definition.role
        ? remap(definition.role, data)
        : [];
    const roles = Array.isArray(mappedRoles) ? mappedRoles : mappedRoles ? [mappedRoles] : [];

    const { data: response } = await axios.put<AppMemberInfo>(
      `${apiUrl}/api/apps/${appId}/app-members/${sub}/role`,
      { roles },
    );

    await refetchDemoAppMembers();

    return response;
  },
];

export const appMemberPropertiesPatch: ActionCreator<'app.member.properties.patch'> = ({
  definition,
  getAppMemberInfo,
  refetchDemoAppMembers,
  remap,
}) => [
  async (data) => {
    const appMemberInfo = getAppMemberInfo();

    if (!appMemberInfo?.sub) {
      // App member is not logged in, do nothing.
      return data;
    }

    const sub = remap(definition.sub, data);
    const properties = remap(definition.properties, data);

    const formData = new FormData();
    assignAppMemberProperties(properties, formData);

    const { data: response } = await axios.patch<AppMemberInfo>(
      `${apiUrl}/api/apps/${appId}/app-members/${sub}/properties`,
      formData,
    );

    await refetchDemoAppMembers();

    return response;
  },
];

export const appMemberDelete: ActionCreator<'app.member.delete'> = ({
  definition,
  getAppMemberInfo,
  refetchDemoAppMembers,
  remap,
}) => [
  async (data) => {
    const appMemberInfo = getAppMemberInfo();

    if (!appMemberInfo?.sub) {
      // App member is not logged in, do nothing.
      return data;
    }

    const sub = remap(definition.sub, data);

    const { data: response } = await axios.delete(`${apiUrl}/api/apps/${appId}/app-members/${sub}`);

    await refetchDemoAppMembers();

    return response;
  },
];
