import { AsyncButton, Message, useMessages, useSimpleForm } from '@appsemble/react-components';
import { type App, type InheritedAppSetting } from '@appsemble/types';
import axios from 'axios';
import { type ReactNode, useCallback } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';

import { useApp } from '../../index.js';
import { messages } from '../messages.js';

interface InheritedSentryProps {
  /**
   * The Sentry DSN which the app inherits.
   */
  readonly inherited: InheritedAppSetting<'sentry'> | null;
}

/**
 * Show to which Sentry DSN an app reports errors and where the DSN comes from.
 */
export function InheritedSentry({ inherited }: InheritedSentryProps): ReactNode {
  const { app, setApp } = useApp();
  const { setValue } = useSimpleForm();
  const push = useMessages();
  const { formatMessage } = useIntl();
  const ownDsn = Boolean(app.sentryDsn);
  const fromOrganization = inherited?.source === 'organization';

  const revert = useCallback(async () => {
    const form = new FormData();
    form.set('sentryDsn', '');
    form.set('sentryEnvironment', '');
    const { data } = await axios.patch<App>(`/api/apps/${app.id}`, form);
    setApp(data);
    setValue('sentryDsn', '');
    setValue('sentryEnvironment', '');
    push({ color: 'success', body: formatMessage(messages.sentryRevertSuccess) });
  }, [app.id, formatMessage, push, setApp, setValue]);

  return (
    <Message>
      <p>
        <FormattedMessage
          {...(inherited?.locked
            ? fromOrganization
              ? messages.sentryLockedOrganization
              : messages.sentryLockedServer
            : ownDsn
              ? messages.sentryApp
              : inherited
                ? fromOrganization
                  ? messages.sentryOrganization
                  : messages.sentryServer
                : messages.sentryNone)}
        />
      </p>
      {inherited && (inherited.locked || !ownDsn) ? (
        <table className="table is-narrow mt-2">
          <tbody>
            {(
              [
                [messages.sentryDsnLabel, inherited.value.dsn],
                [messages.sentryEnvironmentLabel, inherited.value.environment],
              ] as const
            )
              .filter(([, value]) => value != null)
              .map(([label, value]) => (
                <tr key={label.id}>
                  <th>
                    <FormattedMessage {...label} />
                  </th>
                  <td>{value}</td>
                </tr>
              ))}
          </tbody>
        </table>
      ) : null}
      {inherited && ownDsn && !inherited.locked ? (
        <AsyncButton className="mt-2" disabled={app.locked !== 'unlocked'} onClick={revert}>
          <FormattedMessage
            {...(fromOrganization
              ? messages.sentryRevertOrganization
              : messages.sentryRevertServer)}
          />
        </AsyncButton>
      ) : null}
      {inherited?.locked || ownDsn ? null : (
        <p>
          <FormattedMessage {...messages.sentryOverride} />
        </p>
      )}
    </Message>
  );
}
