import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageTag, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly title: NoMessageValues;
  readonly chooseFile: NoMessageValues;
  readonly noFile: NoMessageValues;
  readonly icon: NoMessageValues;
  readonly iconDescription: NoMessageValues;
  readonly visibilityLabel: NoMessageValues;
  readonly visibilityDescription: NoMessageValues;
  readonly public: NoMessageValues;
  readonly unlisted: NoMessageValues;
  readonly private: NoMessageValues;
  readonly showAppDefinitionDescription: NoMessageValues;
  readonly showAppDefinitionLabel: NoMessageValues;
  readonly passwordProtectedLabel: NoMessageValues;
  readonly passwordProtectedDescription: { readonly link: MessageTag };
  readonly passwordLabel: NoMessageValues;
  readonly passwordDescription: NoMessageValues;
  readonly passwordChangeDescription: NoMessageValues;
  readonly appLock: NoMessageValues;
  readonly lockApp: NoMessageValues;
  readonly unlockApp: NoMessageValues;
  readonly lockedDescription: NoMessageValues;
  readonly unlockAppDescription: NoMessageValues;
  readonly lockAppDescription: NoMessageValues;
  readonly lockedSuccessfully: NoMessageValues;
  readonly unlockedSuccessfully: NoMessageValues;
  readonly lockError: NoMessageValues;
  readonly path: NoMessageValues;
  readonly pathDescription: NoMessageValues;
  readonly domain: NoMessageValues;
  readonly domainDescription: { readonly link: MessageTag };
  readonly domainError: NoMessageValues;
  readonly googleAnalyticsIDLabel: NoMessageValues;
  readonly googleAnalyticsIDDescription: { readonly link: MessageTag };
  readonly googleAnalyticsError: NoMessageValues;
  readonly metaPixelIDLabel: NoMessageValues;
  readonly metaPixelIDDescription: { readonly link: MessageTag };
  readonly metaPixelError: NoMessageValues;
  readonly msClarityIDLabel: NoMessageValues;
  readonly msClarityIDDescription: { readonly link: MessageTag };
  readonly msClarityError: NoMessageValues;
  readonly saveChanges: NoMessageValues;
  readonly updateSuccess: NoMessageValues;
  readonly updateError: NoMessageValues;
  readonly updateFailAppLimit: NoMessageValues;
  readonly deleteSuccess: { readonly name: MessageValue };
  readonly delete: NoMessageValues;
  readonly deleteHelp: NoMessageValues;
  readonly deleteWarningTitle: NoMessageValues;
  readonly deleteWarning: NoMessageValues;
  readonly errorDelete: NoMessageValues;
  readonly cancel: NoMessageValues;
  readonly dangerZone: NoMessageValues;
  readonly longDescription: NoMessageValues;
  readonly longDescriptionDescription: NoMessageValues;
  readonly sentryDsnLabel: NoMessageValues;
  readonly sentryDsnDescription: NoMessageValues;
  readonly sentryEnvironmentLabel: NoMessageValues;
  readonly sentryEnvironmentDescription: NoMessageValues;
  readonly sentryApp: NoMessageValues;
  readonly sentryOrganization: NoMessageValues;
  readonly sentryServer: NoMessageValues;
  readonly sentryLockedOrganization: NoMessageValues;
  readonly sentryLockedServer: NoMessageValues;
  readonly sentryNone: NoMessageValues;
  readonly sentryOverride: NoMessageValues;
  readonly sentryRemove: NoMessageValues;
  readonly sentryRemoveSuccess: NoMessageValues;
  readonly sslError: NoMessageValues;
  readonly sslUnknown: NoMessageValues;
  readonly sslMissing: NoMessageValues;
  readonly sslReady: NoMessageValues;
  readonly sslPending: NoMessageValues;
  readonly emailNameLabel: NoMessageValues;
  readonly emailNameDescription: NoMessageValues;
  readonly displayAppMemberNameLabel: NoMessageValues;
  readonly displayAppMemberNameDescription: NoMessageValues;
  readonly displayInstallationPromptLabel: NoMessageValues;
  readonly displayInstallationPromptDescription: NoMessageValues;
  readonly skipGroupInvitesLabel: NoMessageValues;
  readonly skipGroupInvitesDescription: NoMessageValues;
  readonly supportedLanguages: NoMessageValues;
  readonly supportedLanguagesHelp: NoMessageValues;
  readonly totpLabel: NoMessageValues;
  readonly totpDescription: NoMessageValues;
  readonly totpDisabled: NoMessageValues;
  readonly totpEnabled: NoMessageValues;
  readonly totpRequired: NoMessageValues;
  readonly totpDisabledDemoMode: NoMessageValues;
}>({
  title: {
    id: 'studio.D3idYv',
    defaultMessage: 'Settings',
  },
  chooseFile: {
    id: 'studio.86RD6b',
    defaultMessage: 'Choose file…',
  },
  noFile: {
    id: 'studio.FTFqXw',
    defaultMessage: 'No file chosen',
  },
  icon: {
    id: 'studio.kk4TVW',
    defaultMessage: 'Icon',
  },
  iconDescription: {
    id: 'studio.oBKJPq',
    defaultMessage: 'The icon that will be shown to the user.',
  },
  visibilityLabel: {
    id: 'studio.JAkIqb',
    defaultMessage: 'Visibility',
  },
  visibilityDescription: {
    id: 'studio.JMlZGy',
    defaultMessage:
      'Public apps are available in the app store. Unlisted apps aren’t listed publicly, but they are accessible using a direct link. Private apps are only visible to organization members.',
  },
  public: {
    id: 'studio.uhu5aG',
    defaultMessage: 'Public',
  },
  unlisted: {
    id: 'studio.HalL+U',
    defaultMessage: 'Unlisted',
  },
  private: {
    id: 'studio.viXE32',
    defaultMessage: 'Private',
  },
  showAppDefinitionDescription: {
    id: 'studio.wzfH0V',
    defaultMessage: 'If checked, other people may view the app definition of this app.',
  },
  showAppDefinitionLabel: {
    id: 'studio.FhSRwt',
    defaultMessage: 'Show app definition',
  },
  passwordProtectedLabel: {
    id: 'studio.FhB/3o',
    defaultMessage: 'Password protection',
  },
  passwordProtectedDescription: {
    id: 'studio.ilr2Tp',
    defaultMessage:
      'If checked, visitors must enter a password to open the app. Read more in the <link>documentation</link>.',
  },
  passwordLabel: {
    id: 'studio.5sg7KC',
    defaultMessage: 'Password',
  },
  passwordDescription: {
    id: 'studio.2CYe3Z',
    defaultMessage: 'The password visitors must enter. Share it with everyone who may use the app.',
  },
  passwordChangeDescription: {
    id: 'studio.kjJyF+',
    defaultMessage:
      'Enter a new password to replace the current one, or leave this empty to keep it.',
  },
  appLock: {
    id: 'studio.5JnqzW',
    defaultMessage: 'App lock',
  },
  lockApp: {
    id: 'studio.25qIuX',
    defaultMessage: 'Lock app',
  },
  unlockApp: {
    id: 'studio.9G7vKh',
    defaultMessage: 'Unlock app',
  },
  lockedDescription: {
    id: 'studio.GZdAif',
    defaultMessage:
      'If the app is locked, it is prevented from being updated without unlocking it first.',
  },
  unlockAppDescription: {
    id: 'studio.FDU4xh',
    defaultMessage: 'Are you sure you want to unlock this app?',
  },
  lockAppDescription: {
    id: 'studio.jylA9m',
    defaultMessage: 'Are you sure you want to lock this app?',
  },
  lockedSuccessfully: {
    id: 'studio.3dXAUe',
    defaultMessage: 'Successfully locked the app.',
  },
  unlockedSuccessfully: {
    id: 'studio.Z7LWEB',
    defaultMessage: 'Successfully unlocked the app.',
  },
  lockError: {
    id: 'studio.KPt+Jz',
    defaultMessage: 'Something went wrong when trying to change the locked status of the app.',
  },
  path: {
    id: 'studio.Qp1beM',
    defaultMessage: 'Path',
  },
  pathDescription: {
    id: 'studio.DAlJcD',
    defaultMessage: 'The path used to access the app.',
  },
  domain: {
    id: 'studio.bC8rRP',
    defaultMessage: 'Domain name',
  },
  domainDescription: {
    id: 'studio.1P2stX',
    defaultMessage:
      'The domain name on which this app is available. For more information on how to set this up, please refer to the <link>documentation</link>.',
  },
  domainError: {
    id: 'studio.9Jktf3',
    defaultMessage: 'This must be a valid domain name without a protocol',
  },
  googleAnalyticsIDLabel: {
    id: 'studio.ZwFww6',
    defaultMessage: 'Google Analytics ID',
  },
  googleAnalyticsIDDescription: {
    id: 'studio.w6wF5r',
    defaultMessage:
      'If this is specified, Google analytics will be applied to your app. For more information, please refer to the <link>documentation</link>.',
  },
  googleAnalyticsError: {
    id: 'studio.slZvEA',
    defaultMessage: 'This needs to be a valid Google Analytics ID',
  },
  metaPixelIDLabel: {
    id: 'studio.y7GjxX',
    defaultMessage: 'Meta Pixel ID',
  },
  metaPixelIDDescription: {
    id: 'studio.//39+D',
    defaultMessage:
      'If this is specified, Meta Pixel will be applied to your app. For more information, please refer to the <link>documentation</link>.',
  },
  metaPixelError: {
    id: 'studio.TGLI74',
    defaultMessage: 'This needs to be a valid Meta Pixel ID',
  },
  msClarityIDLabel: {
    id: 'studio.+gcqF7',
    defaultMessage: 'MS Clarity project ID',
  },
  msClarityIDDescription: {
    id: 'studio.u4ctdO',
    defaultMessage:
      'If this is specified, MS Clarity will be applied to your app. For more information, please refer to the <link>documentation</link>.',
  },
  msClarityError: {
    id: 'studio.YorHyj',
    defaultMessage: 'This needs to be a valid MS Clarity project ID',
  },
  saveChanges: {
    id: 'studio.X0ha1a',
    defaultMessage: 'Save changes',
  },
  updateSuccess: {
    id: 'studio.906mKa',
    defaultMessage: 'Successfully updated settings.',
  },
  updateError: {
    id: 'studio.iCOmfv',
    defaultMessage: 'Something went wrong when trying to update the settings.',
  },
  updateFailAppLimit: {
    id: 'studio.07b/vz',
    defaultMessage:
      'Update failed due to reaching the limit for publishing apps please upgrade your subscription or delist another app.',
  },
  deleteSuccess: {
    id: 'studio.IJ+Fig',
    defaultMessage: 'Successfully deleted app {name}',
  },
  delete: {
    id: 'studio.3I6uVw',
    defaultMessage: 'Delete app',
  },
  deleteHelp: {
    id: 'studio.V2zuAg',
    defaultMessage: 'Deleting an app cannot be undone.',
  },
  deleteWarningTitle: {
    id: 'studio.2r064T',
    defaultMessage: 'Deleting app',
  },
  deleteWarning: {
    id: 'studio.NWBNwU',
    defaultMessage: 'Are you sure you want to delete this app? This action cannot be reverted.',
  },
  errorDelete: {
    id: 'studio.RglIKq',
    defaultMessage: 'Something went wrong trying to delete this app',
  },
  cancel: {
    id: 'studio.47FYwb',
    defaultMessage: 'Cancel',
  },
  dangerZone: {
    id: 'studio.1fFBqQ',
    defaultMessage: 'Dangerous actions',
  },
  longDescription: {
    id: 'studio.LP673Z',
    defaultMessage: 'Long description',
  },
  longDescriptionDescription: {
    id: 'studio.otg9XH',
    defaultMessage:
      'This field can be used to describe the app in more detail than the app’s description. Supports Markdown syntax.',
  },
  sentryDsnLabel: {
    id: 'studio.fqTGpE',
    defaultMessage: 'Sentry DSN',
  },
  sentryDsnDescription: {
    id: 'studio.axkCem',
    defaultMessage:
      'If this is specified, Sentry monitoring and error tracking will be applied to your app.',
  },
  sentryEnvironmentLabel: {
    id: 'studio.XD8sl2',
    defaultMessage: 'Sentry environment',
  },
  sentryEnvironmentDescription: {
    id: 'studio.MkELgR',
    defaultMessage:
      'The environment that should be passed to Sentry when using a custom Sentry DSN.',
  },
  sentryApp: {
    defaultMessage: 'This app reports errors to its own Sentry DSN.',
    id: 'studio.uufBwj',
  },
  sentryOrganization: {
    defaultMessage: 'This app reports errors to the Sentry DSN of its organization.',
    id: 'studio.+FOOci',
  },
  sentryServer: {
    defaultMessage: 'This app reports errors to the Sentry DSN of this Appsemble installation.',
    id: 'studio.RUBBLk',
  },
  sentryLockedOrganization: {
    defaultMessage:
      'The system administrator requires this app to report errors to the Sentry DSN of its organization.',
    id: 'studio.KCsd8I',
  },
  sentryLockedServer: {
    defaultMessage:
      'The system administrator requires this app to report errors to the Sentry DSN of this Appsemble installation.',
    id: 'studio.DucqlU',
  },
  sentryNone: {
    defaultMessage:
      'This Appsemble installation has no Sentry DSN for apps, so the app reports errors only to a Sentry DSN of its own.',
    id: 'studio.K9VhrG',
  },
  sentryOverride: {
    defaultMessage:
      'Fill in a Sentry DSN below to report errors to a Sentry project of the app instead.',
    id: 'studio.8v/yud',
  },
  sentryRemove: {
    defaultMessage: 'Remove the Sentry DSN of this app',
    id: 'studio.Zi+IPc',
  },
  sentryRemoveSuccess: {
    defaultMessage: 'Removed the Sentry DSN of this app',
    id: 'studio.IbkrUd',
  },
  sslError: {
    id: 'studio.0gbG2D',
    defaultMessage: 'There was a problem generating an SSL certificate for this domain',
  },
  sslUnknown: {
    id: 'studio.XpziH6',
    defaultMessage: 'The current status of the SSL certificate is unknown',
  },
  sslMissing: {
    id: 'studio.ssWhHg',
    defaultMessage:
      'The SSL certificate is missing. If this persists, try updating this field an changing it back.',
  },
  sslReady: {
    id: 'studio.OO/TkO',
    defaultMessage: 'Your app is secured using SSL',
  },
  sslPending: {
    id: 'studio.oBSs4o',
    defaultMessage:
      'Your SSL certificate is being generated. This may take up to 24 hours, but it’s usually faster.',
  },
  emailNameLabel: {
    id: 'studio.25w127',
    defaultMessage: 'Email name',
  },
  emailNameDescription: {
    id: 'studio.Nxyyqc',
    defaultMessage:
      'The name displayed for emails sent for this app. The email address won’t change.',
  },
  displayAppMemberNameLabel: {
    id: 'studio.aVzfKh',
    defaultMessage: 'Display app member name',
  },
  displayAppMemberNameDescription: {
    id: 'studio.ipo4aU',
    defaultMessage:
      "Whether to display the logged in app member's name in the title bar, if the name is not available email is displayed",
  },
  displayInstallationPromptLabel: {
    id: 'studio.PzoRtl',
    defaultMessage: 'Prompt app install',
  },
  displayInstallationPromptDescription: {
    id: 'studio.L5Cie6',
    defaultMessage: 'Whether to display installation prompts to the users of the app',
  },
  skipGroupInvitesLabel: {
    id: 'studio.pm8anK',
    defaultMessage: 'Skip group invites',
  },
  skipGroupInvitesDescription: {
    id: 'studio.UGq/Er',
    defaultMessage: 'Whether to skip sending group invite emails and add group members directly',
  },
  supportedLanguages: {
    id: 'studio.Xu3qea',
    defaultMessage: 'Supported languages',
  },
  supportedLanguagesHelp: {
    id: 'studio.q+JBOt',
    defaultMessage: 'Languages officially supported by the app',
  },
  totpLabel: {
    id: 'studio.j+ZWYD',
    defaultMessage: 'Two-Factor Authentication (TOTP)',
  },
  totpDescription: {
    id: 'studio.il4rxp',
    defaultMessage:
      'Configure whether two-factor authentication (TOTP) is available for app members. When set to "Required", all app members must set up TOTP to use the app. WARNING: Setting "Required" will lock out existing users who have not yet enabled 2FA.',
  },
  totpDisabled: {
    id: 'studio.tthToS',
    defaultMessage: 'Disabled',
  },
  totpEnabled: {
    id: 'studio.79VsNo',
    defaultMessage: 'Enabled (optional)',
  },
  totpRequired: {
    id: 'studio.Seanpx',
    defaultMessage: 'Required',
  },
  totpDisabledDemoMode: {
    id: 'studio.mQhIG5',
    defaultMessage: 'Two-factor authentication cannot be enabled for demo mode apps.',
  },
});
