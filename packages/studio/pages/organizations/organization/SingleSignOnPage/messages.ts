import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly domains: NoMessageValues;
  readonly domainHelp: { readonly name: MessageValue; readonly value: MessageValue };
  readonly domain: NoMessageValues;
  readonly verifyAndAddDomain: NoMessageValues;
  readonly removeDomain: { readonly domain: MessageValue };
  readonly domainManaged: NoMessageValues;
  readonly domainError: NoMessageValues;
  readonly verify: NoMessageValues;
  readonly verifyHelp: NoMessageValues;
  readonly title: NoMessageValues;
  readonly loadError: NoMessageValues;
  readonly managed: NoMessageValues;
  readonly name: NoMessageValues;
  readonly issuer: NoMessageValues;
  readonly clientId: NoMessageValues;
  readonly clientSecret: NoMessageValues;
  readonly keepSecret: NoMessageValues;
  readonly scope: NoMessageValues;
  readonly groupClaim: NoMessageValues;
  readonly policy: NoMessageValues;
  readonly optional: NoMessageValues;
  readonly required: NoMessageValues;
  readonly requiredGuests: NoMessageValues;
  readonly methods: NoMessageValues;
  readonly password: NoMessageValues;
  readonly github: NoMessageValues;
  readonly gitlab: NoMessageValues;
  readonly google: NoMessageValues;
  readonly mappings: NoMessageValues;
  readonly mappingHelp: NoMessageValues;
  readonly mapping: { readonly number: MessageValue };
  readonly group: NoMessageValues;
  readonly role: NoMessageValues;
  readonly addMapping: NoMessageValues;
  readonly removeMapping: { readonly number: MessageValue };
  readonly save: NoMessageValues;
  readonly saved: NoMessageValues;
  readonly saveError: NoMessageValues;
  readonly signInAgain: { readonly name: MessageValue };
  readonly remove: NoMessageValues;
  readonly removeBody: NoMessageValues;
  readonly cancel: NoMessageValues;
  readonly configureLogin: NoMessageValues;
}>({
  domains: {
    id: 'studio.LcPSSo',
    defaultMessage: 'Email domains for sign-in discovery',
  },
  domainHelp: {
    id: 'studio.65YOOQ',
    defaultMessage:
      'Publish a DNS TXT record named {name} with the value {value}, then verify and add the domain. Add each email domain and alias separately.',
  },
  domain: {
    id: 'studio.Wrwi+e',
    defaultMessage: 'Email domain',
  },
  verifyAndAddDomain: {
    id: 'studio.+jUE3K',
    defaultMessage: 'Verify and add domain',
  },
  removeDomain: {
    id: 'studio.7tU4Fa',
    defaultMessage: 'Remove {domain}',
  },
  domainManaged: {
    id: 'studio.PKMe8/',
    defaultMessage: 'Trusted by deployment configuration',
  },
  domainError: {
    id: 'studio.kOhY6v',
    defaultMessage: 'Unable to update email domains.',
  },
  verify: {
    id: 'studio.r+ZN4X',
    defaultMessage: 'Verify connection and save',
  },
  verifyHelp: {
    id: 'studio.PDKeBJ',
    defaultMessage:
      'Sign in with an account whose groups map to Owner to verify this connection. Settings are saved after verification succeeds.',
  },
  title: {
    id: 'studio.YQJkxw',
    defaultMessage: 'Single sign-on',
  },
  loadError: {
    id: 'studio.emkdvL',
    defaultMessage: 'Unable to load single sign-on settings.',
  },
  managed: {
    id: 'studio.J1CCuY',
    defaultMessage: 'These single sign-on settings are managed by your deployment configuration.',
  },
  name: {
    id: 'studio./6zD3t',
    defaultMessage: 'Provider name',
  },
  issuer: {
    id: 'studio.159pCl',
    defaultMessage: 'Issuer URL',
  },
  clientId: {
    id: 'studio.U5+MBC',
    defaultMessage: 'Client ID',
  },
  clientSecret: {
    id: 'studio.B7p2EC',
    defaultMessage: 'Client secret',
  },
  keepSecret: {
    id: 'studio.qpjF+M',
    defaultMessage: 'Leave empty to keep the configured client secret.',
  },
  scope: {
    id: 'studio.joDyyj',
    defaultMessage: 'Scopes',
  },
  groupClaim: {
    id: 'studio.mQpSGm',
    defaultMessage: 'Group claim',
  },
  policy: {
    id: 'studio.ZyrooY',
    defaultMessage: 'Organization sign-in policy',
  },
  optional: {
    id: 'studio.1FEdBO',
    defaultMessage: 'Allow single sign-on and other permitted methods',
  },
  required: {
    id: 'studio.ORYf6z',
    defaultMessage: 'Require organization single sign-on for everyone',
  },
  requiredGuests: {
    id: 'studio.a9+8Ob',
    defaultMessage: 'Require single sign-on for staff; allow invited external guests',
  },
  methods: {
    id: 'studio.b9cOzd',
    defaultMessage: 'Other permitted sign-in methods',
  },
  password: {
    id: 'studio.5sg7KC',
    defaultMessage: 'Password',
  },
  github: {
    id: 'studio.wO9wb5',
    defaultMessage: 'GitHub',
  },
  gitlab: {
    id: 'studio.WMDO+N',
    defaultMessage: 'GitLab',
  },
  google: {
    id: 'studio.lzgH40',
    defaultMessage: 'Google',
  },
  mappings: {
    id: 'studio.V66Dvb',
    defaultMessage: 'Group-to-role mappings',
  },
  mappingHelp: {
    id: 'studio.AY9MA0',
    defaultMessage:
      'Staff receive the combined permissions of matching groups. No matching group grants no organization access.',
  },
  mapping: {
    id: 'studio.BJXtVa',
    defaultMessage: 'Group mapping {number}',
  },
  group: {
    id: 'studio.HpoDwk',
    defaultMessage: 'Group',
  },
  role: {
    id: 'studio.QNPJfb',
    defaultMessage: 'Organization role',
  },
  addMapping: {
    id: 'studio.WaVgGm',
    defaultMessage: 'Add group mapping',
  },
  removeMapping: {
    id: 'studio.bZ517R',
    defaultMessage: 'Remove group mapping {number}',
  },
  save: {
    id: 'studio.gCeNmM',
    defaultMessage: 'Save single sign-on settings',
  },
  saved: {
    id: 'studio.oHAq1k',
    defaultMessage: 'Single sign-on settings saved.',
  },
  saveError: {
    id: 'studio.a0/ndS',
    defaultMessage: 'Unable to save single sign-on settings.',
  },
  signInAgain: {
    id: 'studio.757xLA',
    defaultMessage: 'Sign in again with {name}',
  },
  remove: {
    id: 'studio.V5HfT6',
    defaultMessage: 'Remove single sign-on configuration',
  },
  removeBody: {
    id: 'studio.mY5/Zt',
    defaultMessage:
      "Remove this organization's single sign-on configuration? Members managed by single sign-on are removed from the organization; you keep Owner access.",
  },
  cancel: {
    id: 'studio.47FYwb',
    defaultMessage: 'Cancel',
  },
  configureLogin: {
    id: 'studio.3NHM4S',
    defaultMessage: 'Sign in or link your organization account',
  },
});
