import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly guest: NoMessageValues;
  readonly managedRoles: NoMessageValues;
  readonly ssoUsernames: { readonly usernames: MessageValue };
  readonly Member: NoMessageValues;
  readonly AppTranslator: NoMessageValues;
  readonly AppContentsExplorer: NoMessageValues;
  readonly AppContentsManager: NoMessageValues;
  readonly AppMemberManager: NoMessageValues;
  readonly AppGroupManager: NoMessageValues;
  readonly AppGroupMembersManager: NoMessageValues;
  readonly AppManager: NoMessageValues;
  readonly AppCollectionManager: NoMessageValues;
  readonly BlockManager: NoMessageValues;
  readonly Maintainer: NoMessageValues;
  readonly Owner: NoMessageValues;
  readonly deleteMember: NoMessageValues;
  readonly cancelLabel: NoMessageValues;
  readonly deleteConfirmationBody: { readonly member: MessageValue };
  readonly deleteSuccess: { readonly member: MessageValue };
  readonly leaving: NoMessageValues;
  readonly leaveConfirmationBody: NoMessageValues;
  readonly you: NoMessageValues;
  readonly leave: NoMessageValues;
}>({
  guest: {
    id: 'studio.f6U5Gw',
    defaultMessage: 'External guest',
  },
  managedRoles: {
    id: 'studio.Tmgs0I',
    defaultMessage: 'Managed by single sign-on:',
  },
  ssoUsernames: {
    id: 'studio.g/fbsx',
    defaultMessage: 'Single sign-on account: {usernames}',
  },
  Member: {
    id: 'studio.7L86Z5',
    defaultMessage: 'Member',
  },
  AppTranslator: {
    id: 'studio.Vg+/cC',
    defaultMessage: 'AppTranslator',
  },
  AppContentsExplorer: {
    id: 'studio.vUOBIG',
    defaultMessage: 'AppContentsExplorer',
  },
  AppContentsManager: {
    id: 'studio.ebfZw6',
    defaultMessage: 'AppContentsManager',
  },
  AppMemberManager: {
    id: 'studio.7IeO4D',
    defaultMessage: 'AppMemberManager',
  },
  AppGroupManager: {
    id: 'studio.2Ai+M8',
    defaultMessage: 'AppGroupManager',
  },
  AppGroupMembersManager: {
    id: 'studio.im867P',
    defaultMessage: 'AppGroupMembersManager',
  },
  AppManager: {
    id: 'studio.o61GlD',
    defaultMessage: 'AppManager',
  },
  AppCollectionManager: {
    id: 'studio.VDt0tf',
    defaultMessage: 'AppCollectionManager',
  },
  BlockManager: {
    id: 'studio.xfR9j2',
    defaultMessage: 'BlockManager',
  },
  Maintainer: {
    id: 'studio.eXDZGQ',
    defaultMessage: 'Maintainer',
  },
  Owner: {
    id: 'studio.zINlao',
    defaultMessage: 'Owner',
  },
  deleteMember: {
    id: 'studio.7EMBrV',
    defaultMessage: 'Delete member',
  },
  cancelLabel: {
    id: 'studio.47FYwb',
    defaultMessage: 'Cancel',
  },
  deleteConfirmationBody: {
    id: 'studio.RJTU10',
    defaultMessage: 'Are you sure you want to remove {member} from this organization?',
  },
  deleteSuccess: {
    id: 'studio.9laEii',
    defaultMessage: '{member} was successfully removed from the organization',
  },
  leaving: {
    id: 'studio.yA2xBS',
    defaultMessage: 'Leaving organization',
  },
  leaveConfirmationBody: {
    id: 'studio.91p+PL',
    defaultMessage: 'Are you sure you want to leave this organization?',
  },
  you: {
    id: 'studio.jSeYNv',
    defaultMessage: 'It’s you',
  },
  leave: {
    id: 'studio.fnihsY',
    defaultMessage: 'Leave',
  },
});
