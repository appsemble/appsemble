import { AsyncButton, Message, useMessages, useSimpleForm } from '@appsemble/react-components';
import { type App, type AppSetting } from '@appsemble/types';
import axios from 'axios';
import { type ReactNode, useCallback } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';

import { useApp } from '../../index.js';
import { messages } from '../messages.js';

interface InheritedSentryProps {
  /**
   * The Sentry DSN which the app uses, or `null` if it has none.
   */
  readonly setting: AppSetting<'sentry'> | null;

  /**
   * Called when the app's own Sentry DSN has been removed.
   */
  readonly onRemoved: () => void;
}

/**
 * Show to which Sentry DSN an app reports errors and where the DSN comes from.
 */
export function InheritedSentry({ onRemoved, setting }: InheritedSentryProps): ReactNode {
  const { app, setApp } = useApp();
  const { setValue } = useSimpleForm();
  const push = useMessages();
  const { formatMessage } = useIntl();
  const inherited = setting && setting.source !== 'app' ? setting : null;

  const remove = useCallback(async () => {
    const form = new FormData();
    form.set('sentryDsn', '');
    form.set('sentryEnvironment', '');
    const { data } = await axios.patch<App>(`/api/apps/${app.id}`, form);
    setApp(data);
    setValue('sentryDsn', '');
    setValue('sentryEnvironment', '');
    push({ color: 'success', body: formatMessage(messages.sentryRemoveSuccess) });
    onRemoved();
  }, [app.id, formatMessage, onRemoved, push, setApp, setValue]);

  return (
    <Message>
      <p>
        <FormattedMessage
          {...(setting?.locked
            ? setting.source === 'organization'
              ? messages.sentryLockedOrganization
              : messages.sentryLockedServer
            : setting
              ? {
                  app: messages.sentryApp,
                  organization: messages.sentryOrganization,
                  server: messages.sentryServer,
                }[setting.source]
              : messages.sentryNone)}
        />
      </p>
      {inherited ? (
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
      {setting?.source === 'app' ? (
        <AsyncButton className="mt-2" disabled={app.locked !== 'unlocked'} onClick={remove}>
          <FormattedMessage {...messages.sentryRemove} />
        </AsyncButton>
      ) : null}
      {inherited && !inherited.locked ? (
        <p>
          <FormattedMessage {...messages.sentryOverride} />
        </p>
      ) : null}
    </Message>
  );
}
