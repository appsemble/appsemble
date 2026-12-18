import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly title: NoMessageValues;
  readonly errorUpdate: NoMessageValues;
  readonly validationErrors: { readonly errors: MessageValue };
  readonly uniqueConstraintConflict: {
    readonly fields: MessageValue;
    readonly resourceType: MessageValue;
  };
  readonly uniqueConstraintInvalidValue: {
    readonly field: MessageValue;
    readonly resourceType: MessageValue;
  };
  readonly updateSuccess: NoMessageValues;
  readonly resourceWarningTitle: NoMessageValues;
  readonly switchToGuiEditor: NoMessageValues;
  readonly enterFullscreen: NoMessageValues;
  readonly exitFullscreen: NoMessageValues;
  readonly previewFormat: NoMessageValues;
  readonly experimental: NoMessageValues;
  readonly resourceWarning: NoMessageValues;
  readonly preview: NoMessageValues;
  readonly publish: NoMessageValues;
  readonly viewLive: NoMessageValues;
  readonly app: NoMessageValues;
  readonly coreStyle: NoMessageValues;
  readonly sharedStyle: NoMessageValues;
  readonly shortcuts: NoMessageValues;
  readonly cancel: NoMessageValues;
  readonly notification: NoMessageValues;
  readonly openPreview: NoMessageValues;
}>({
  title: {
    id: 'studio.fWKwFM',
    defaultMessage: 'Editor',
  },
  errorUpdate: {
    id: 'studio.Hm155y',
    defaultMessage: 'Something went wrong trying to update the app definition',
  },
  validationErrors: {
    id: 'studio.dvSaSh',
    defaultMessage: 'The app definition is invalid:\n{errors}',
  },
  uniqueConstraintConflict: {
    id: 'studio.AxezJm',
    defaultMessage:
      'Existing {resourceType} resources contain duplicate values for {fields}. Update or delete the conflicting resources first.',
  },
  uniqueConstraintInvalidValue: {
    id: 'studio.9MjFEA',
    defaultMessage: 'Existing {resourceType} resources contain invalid values for {field}.',
  },
  updateSuccess: {
    id: 'studio.HcRiD4',
    defaultMessage: 'Successfully updated app definition',
  },
  resourceWarningTitle: {
    id: 'studio.kg2p7g',
    defaultMessage: 'Resource warning',
  },
  switchToGuiEditor: {
    id: 'studio.EXhZn5',
    defaultMessage: 'Switch to GUI editor',
  },
  enterFullscreen: {
    id: 'studio.li2TA0',
    defaultMessage: 'Enter fullscreen',
  },
  exitFullscreen: {
    id: 'studio.3OrdgP',
    defaultMessage: 'Exit fullscreen',
  },
  previewFormat: {
    id: 'studio.fTTNTo',
    defaultMessage: 'Preview format:',
  },
  experimental: {
    id: 'studio.E8xLz8',
    defaultMessage: '- experimental',
  },
  resourceWarning: {
    id: 'studio.JvxqIq',
    defaultMessage:
      'The resource definitions in this app definition contain different data from the original. This may cause unexpected results when using older data.',
  },
  preview: {
    id: 'studio.TJo5E6',
    defaultMessage: 'Preview',
  },
  publish: {
    id: 'studio.syEQFE',
    defaultMessage: 'Publish',
  },
  viewLive: {
    id: 'studio.e/yUi3',
    defaultMessage: 'View live',
  },
  app: {
    id: 'studio.2rUVsU',
    defaultMessage: 'App',
  },
  coreStyle: {
    id: 'studio.sS88v+',
    defaultMessage: 'Core style',
  },
  sharedStyle: {
    id: 'studio.teY0dK',
    defaultMessage: 'Shared style',
  },
  shortcuts: {
    id: 'studio.7FAwwk',
    defaultMessage: 'Shortcuts',
  },
  cancel: {
    id: 'studio.47FYwb',
    defaultMessage: 'Cancel',
  },
  notification: {
    id: 'studio.5PF1nV',
    defaultMessage: 'You have unsaved changes. Do you wish to continue?',
  },
  openPreview: {
    id: 'studio.97zyiz',
    defaultMessage: 'Open preview',
  },
});
