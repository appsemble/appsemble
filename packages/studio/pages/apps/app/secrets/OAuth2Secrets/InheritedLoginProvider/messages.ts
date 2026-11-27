import { defineMessages } from 'react-intl';

export const messages = defineMessages({
  organization: {
    defaultMessage: 'This app logs users in through the login provider of its organization.',
    id: 'studio.RukDES',
  },
  server: {
    defaultMessage:
      'This app logs users in through the login provider of this Appsemble installation.',
    id: 'studio.kwlz2o',
  },
  lockedOrganization: {
    defaultMessage:
      'The system administrator requires this app to log users in through the login provider of its organization.',
    id: 'studio.X1ZuFH',
  },
  lockedServer: {
    defaultMessage:
      'The system administrator requires this app to log users in through the login provider of this Appsemble installation.',
    id: 'studio.Av+BSv',
  },
  unused: {
    defaultMessage: 'The app does not use its own OAuth2 secrets below.',
    id: 'studio.KPwARF',
  },
  own: {
    defaultMessage: 'This app logs users in through its own OAuth2 secrets below.',
    id: 'studio.OYpb6B',
  },
  override: {
    defaultMessage:
      'Add an OAuth2 secret to log users in through a login provider of the app instead.',
    id: 'studio.RiRpTS',
  },
  revertOrganization: {
    defaultMessage: 'Use the login provider of the organization',
    id: 'studio.yMlgby',
  },
  revertServer: {
    defaultMessage: 'Use the login provider of this Appsemble installation',
    id: 'studio.Z7V0kr',
  },
  revertTitle: {
    defaultMessage: 'Use the inherited login provider',
    id: 'studio.zCcHzn',
  },
  revertBody: {
    defaultMessage:
      'This deletes the OAuth2 secrets of the app. Users who logged in through a secret with the token URL of the inherited provider keep their account.',
    id: 'studio.K8YWj6',
  },
  cancel: {
    defaultMessage: 'Cancel',
    id: 'studio.47FYwb',
  },
  name: {
    defaultMessage: 'Name',
    id: 'studio.HAlOn1',
  },
  issuer: {
    defaultMessage: 'Issuer',
    id: 'studio.uDcCXN',
  },
  clientId: {
    defaultMessage: 'Client ID',
    id: 'studio.U5+MBC',
  },
  scope: {
    defaultMessage: 'Scope',
    id: 'studio.nso3Mj',
  },
  groupClaim: {
    defaultMessage: 'Group claim',
    id: 'studio.mQpSGm',
  },
  roleMappings: {
    defaultMessage: 'Role mappings',
    id: 'studio.Q9LqJX',
  },
  roleMappingsHelp: {
    defaultMessage:
      'Configure exact external-group to app-role mappings. When mappings are configured, users without a match cannot sign in.',
    id: 'studio.u6ZJe+',
  },
  save: {
    defaultMessage: 'Save role mappings',
    id: 'studio.mIoohp',
  },
  saved: {
    defaultMessage: 'The role mappings were saved',
    id: 'studio.LVI+df',
  },
  saveError: {
    defaultMessage: 'Something went wrong when saving the role mappings',
    id: 'studio.3r5sQ6',
  },
});
