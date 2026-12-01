import {
  Button,
  JSONField,
  Message,
  SimpleForm,
  SimpleFormError,
  SimpleFormField,
  SimpleSubmit,
  useConfirmation,
  useMessages,
} from '@appsemble/react-components';
import {
  type AppLoginRoleMapping,
  type AppSetting,
  type InheritedAppSetting,
} from '@appsemble/types';
import axios from 'axios';
import { type ReactNode, useCallback } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';

import { messages } from './messages.js';
import { useApp } from '../../../index.js';

export interface AppLoginProviderSettings {
  setting: AppSetting<'login'> | null;
  inherited: InheritedAppSetting<'login'> | null;
  roleMappings: AppLoginRoleMapping[];
}

interface InheritedLoginProviderProps {
  /**
   * Whether the app has OAuth2 secrets of its own.
   */
  readonly hasOwnSecrets: boolean;

  /**
   * Called when the app's own OAuth2 secrets have been deleted.
   */
  readonly onReverted: () => void;

  /**
   * The login provider the app uses, the one it inherits, and the app's role mappings for it.
   */
  readonly settings: AppLoginProviderSettings & { inherited: InheritedAppSetting<'login'> };
}

/**
 * Show the login provider which an app inherits, and the app's role mappings for it.
 */
export function InheritedLoginProvider({
  hasOwnSecrets,
  onReverted,
  settings: { inherited, roleMappings, setting },
}: InheritedLoginProviderProps): ReactNode {
  const { app } = useApp();
  const push = useMessages();
  const { formatMessage } = useIntl();
  const fromOrganization = inherited.source === 'organization';
  const active = setting?.source !== 'app';

  const revert = useConfirmation({
    title: <FormattedMessage {...messages.revertTitle} />,
    body: <FormattedMessage {...messages.revertBody} />,
    cancelLabel: <FormattedMessage {...messages.cancel} />,
    confirmLabel: (
      <FormattedMessage
        {...(fromOrganization ? messages.revertOrganization : messages.revertServer)}
      />
    ),
    async action() {
      await axios.delete(`/api/apps/${app.id}/secrets/oauth2`);
      onReverted();
    },
  });

  const saveRoleMappings = useCallback(
    async (values: { roleMappings: AppLoginRoleMapping[] }) => {
      await axios.patch(`/api/apps/${app.id}/login-provider`, values);
      push({ color: 'success', body: formatMessage(messages.saved) });
    },
    [app, formatMessage, push],
  );

  if (!active) {
    return (
      <Message className="mb-4">
        <p>
          <FormattedMessage {...messages.own} />
        </p>
        <Button className="mt-2" disabled={app.locked !== 'unlocked'} onClick={revert}>
          <FormattedMessage
            {...(fromOrganization ? messages.revertOrganization : messages.revertServer)}
          />
        </Button>
      </Message>
    );
  }

  return (
    <Message className="mb-4">
      <p>
        <FormattedMessage
          {...(inherited.locked
            ? fromOrganization
              ? messages.lockedOrganization
              : messages.lockedServer
            : fromOrganization
              ? messages.organization
              : messages.server)}
        />
      </p>
      {hasOwnSecrets ? (
        <p>
          <FormattedMessage {...messages.unused} />
        </p>
      ) : null}
      <table className="table is-narrow my-2">
        <tbody>
          {(
            [
              [messages.name, inherited.value.name],
              [messages.issuer, inherited.value.issuer],
              [messages.clientId, inherited.value.clientId],
              [messages.scope, inherited.value.scope],
              [messages.groupClaim, inherited.value.groupClaim],
            ] as const
          ).map(([label, value]) => (
            <tr key={label.id}>
              <th>
                <FormattedMessage {...label} />
              </th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <SimpleForm defaultValues={{ roleMappings }} onSubmit={saveRoleMappings}>
        <SimpleFormField
          component={JSONField}
          disabled={app.locked !== 'unlocked'}
          help={<FormattedMessage {...messages.roleMappingsHelp} />}
          label={<FormattedMessage {...messages.roleMappings} />}
          name="roleMappings"
        />
        <SimpleFormError>{() => <FormattedMessage {...messages.saveError} />}</SimpleFormError>
        <SimpleSubmit disabled={app.locked !== 'unlocked'}>
          <FormattedMessage {...messages.save} />
        </SimpleSubmit>
      </SimpleForm>
      {inherited.locked ? null : (
        <p className="mt-2">
          <FormattedMessage {...messages.override} />
        </p>
      )}
    </Message>
  );
}
