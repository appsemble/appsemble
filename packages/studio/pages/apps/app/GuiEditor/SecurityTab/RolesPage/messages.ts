import { defineMessages } from 'react-intl';
import type { NoMessageValues, MessageValue } from 'react-intl';

export const messages = defineMessages<{
  readonly roleAlreadyExists: NoMessageValues;
  readonly roleNameLabel: NoMessageValues;
  readonly cancelRoleNameButton: NoMessageValues;
  readonly editRoleNameButton: NoMessageValues;
  readonly editNameRoleTitle: NoMessageValues;
  readonly editRoleNameDescription: NoMessageValues;
  readonly defaultPageLabel: NoMessageValues;
  readonly noneLabel: NoMessageValues;
  readonly roleDescriptionLabel: NoMessageValues;
  readonly roleInheritedLabel: NoMessageValues;
  readonly deleteRoleButton: NoMessageValues;
  readonly roleDeleted: { readonly name: MessageValue };
  readonly deleteRole: NoMessageValues;
  readonly deleteRoleWarning: NoMessageValues;
  readonly cancelDeleteRole: NoMessageValues;
  readonly forceDeleteRole: NoMessageValues;
  readonly deleteRoleReferences: NoMessageValues;
  readonly deleteRoleInherited: { readonly roleName: MessageValue };
  readonly deleteRoleInGroupsCreate: { readonly roleName: MessageValue };
  readonly deleteRoleInGroupsInvite: { readonly roleName: MessageValue };
  readonly deleteRoleResourceRoles: { readonly roleName: MessageValue };
  readonly deleteRoleResourceViews: { readonly roleName: MessageValue };
  readonly deleteRoleResourceQuery: { readonly roleName: MessageValue };
  readonly deleteRolePages: { readonly roleName: MessageValue };
  readonly deleteRoleBlocks: { readonly roleName: MessageValue };
  readonly deleteRoleInAppRoles: { readonly roleName: MessageValue };
  readonly deleteRoleInDefaultRole: { readonly roleName: MessageValue };
}>({
  roleAlreadyExists: {
    id: 'studio.USqX/R',
    defaultMessage: 'Role already exists',
  },
  roleNameLabel: {
    id: 'studio.HAlOn1',
    defaultMessage: 'Name',
  },
  cancelRoleNameButton: {
    id: 'studio.47FYwb',
    defaultMessage: 'Cancel',
  },
  editRoleNameButton: {
    id: 'studio.wEQDC6',
    defaultMessage: 'Edit',
  },
  editNameRoleTitle: {
    id: 'studio.8ymeyF',
    defaultMessage: 'Edit role name:',
  },
  editRoleNameDescription: {
    id: 'studio.GNH+fr',
    defaultMessage: 'Changing a role name will change all of its references in the app.',
  },
  defaultPageLabel: {
    id: 'studio.idcebo',
    defaultMessage: 'Default page',
  },
  noneLabel: {
    id: 'studio.450Fty',
    defaultMessage: 'None',
  },
  roleDescriptionLabel: {
    id: 'studio.Q8Qw5B',
    defaultMessage: 'Description',
  },
  roleInheritedLabel: {
    id: 'studio.kK/m4i',
    defaultMessage: 'Inherits from',
  },
  deleteRoleButton: {
    id: 'studio.3yY1p8',
    defaultMessage: 'Delete role',
  },
  roleDeleted: {
    id: 'studio.FICfif',
    defaultMessage: 'The role {name} has been deleted.',
  },
  deleteRole: {
    id: 'studio.3yY1p8',
    defaultMessage: 'Delete role',
  },
  deleteRoleWarning: {
    id: 'studio.XZyOLa',
    defaultMessage:
      'Are you sure you want to delete this role and all of its references in the app?',
  },
  cancelDeleteRole: {
    id: 'studio.47FYwb',
    defaultMessage: 'Cancel',
  },
  forceDeleteRole: {
    id: 'studio.W9pNUn',
    defaultMessage: 'Force delete',
  },
  deleteRoleReferences: {
    id: 'studio.RGtQNE',
    defaultMessage: 'References to this role:',
  },
  deleteRoleInherited: {
    id: 'studio.ILfqTN',
    defaultMessage: '"{roleName}" is being inherited by the following roles:',
  },
  deleteRoleInGroupsCreate: {
    id: 'studio.m48Hbs',
    defaultMessage: '"{roleName}" is being used in in Groups Create.',
  },
  deleteRoleInGroupsInvite: {
    id: 'studio.qP/WLS',
    defaultMessage: '"{roleName}" is being used in in Groups Invite.',
  },
  deleteRoleResourceRoles: {
    id: 'studio.utJghl',
    defaultMessage: 'The following resources are using the role "{roleName}":',
  },
  deleteRoleResourceViews: {
    id: 'studio.6SbtCI',
    defaultMessage: 'The following resource views are using the role "{roleName}":',
  },
  deleteRoleResourceQuery: {
    id: 'studio.s9TOJ9',
    defaultMessage: 'The following resource queries are using the role "{roleName}":',
  },
  deleteRolePages: {
    id: 'studio.W5ovPo',
    defaultMessage: 'The following pages are using the role "{roleName}":',
  },
  deleteRoleBlocks: {
    id: 'studio.Fd+cQF',
    defaultMessage: 'The following blocks are using the role "{roleName}":',
  },
  deleteRoleInAppRoles: {
    id: 'studio.YNK4ka',
    defaultMessage: '"{roleName}" is being used in the app\'s roles.',
  },
  deleteRoleInDefaultRole: {
    id: 'studio.cHKsa/',
    defaultMessage: '"{roleName}" is being used as the app\'s default role.',
  },
});
