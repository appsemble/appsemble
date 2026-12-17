import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly title: NoMessageValues;
  readonly notFound: NoMessageValues;
  readonly home: NoMessageValues;
  readonly price: { readonly price: MessageValue };
  readonly organization: NoMessageValues;
  readonly selectOrganization: NoMessageValues;
  readonly currentPlan: { readonly organization: MessageValue };
  readonly currentPlansError: NoMessageValues;
  readonly noOrganizations: NoMessageValues;
  readonly continue: NoMessageValues;
  readonly createOrganization: NoMessageValues;
  readonly createTitle: NoMessageValues;
  readonly createVerify: NoMessageValues;
}>({
  title: {
    id: 'studio.gczcC5',
    defaultMessage: 'Subscribe',
  },
  notFound: {
    id: 'studio.npfyyS',
    defaultMessage: 'This plan does not exist',
  },
  home: {
    id: 'studio.TTMjD1',
    defaultMessage: 'Go to the Studio home page',
  },
  price: {
    id: 'studio.MZb1qe',
    defaultMessage: '€{price} per month',
  },
  organization: {
    id: 'studio.K56Dim',
    defaultMessage: 'Organization',
  },
  selectOrganization: {
    id: 'studio.MPQ0kS',
    defaultMessage: 'Select an organization',
  },
  currentPlan: {
    id: 'studio.2u1ing',
    defaultMessage: '{organization} (already on this plan)',
  },
  currentPlansError: {
    id: 'studio.BDwtdF',
    defaultMessage: 'Something went wrong when trying to fetch the plans of your organizations.',
  },
  noOrganizations: {
    id: 'studio.SccZ2o',
    defaultMessage:
      'You need an organization whose subscriptions you can manage. Create an organization to subscribe to this plan, or ask the owner of your organization to subscribe.',
  },
  continue: {
    id: 'studio.acrOoz',
    defaultMessage: 'Continue',
  },
  createOrganization: {
    id: 'studio.MNwj2I',
    defaultMessage: 'Create new organization',
  },
  createTitle: {
    id: 'studio.4xkhgP',
    defaultMessage: 'Creating new organization',
  },
  createVerify: {
    id: 'studio.4M0fNr',
    defaultMessage:
      'In order to create a new organization you must first verify your email address. Refresh the page once you have verified your email.',
  },
});
