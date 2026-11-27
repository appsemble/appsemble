import { Message, useData } from '@appsemble/react-components';
import { type AppSettingSource } from '@appsemble/types';
import { type ReactNode } from 'react';
import { FormattedMessage } from 'react-intl';

import { messages } from './messages.js';
import { AsyncDataView } from '../../../../../components/AsyncDataView/index.js';
import { Collapsible } from '../../../../../components/Collapsible/index.js';
import { useApp } from '../../index.js';

export interface AppDatabase {
  source: AppSettingSource;
  host: string;
  port: number;
  name: string;
  locked: boolean;
}

const sourceMessages = {
  app: messages.sourceApp,
  organization: messages.sourceOrganization,
  server: messages.sourceServer,
};

/**
 * Show the database server which holds the database of an app, and where it comes from.
 */
export function DatabaseServer(): ReactNode {
  const { app } = useApp();
  const result = useData<AppDatabase>(`/api/apps/${app.id}/database`);

  return (
    <Collapsible collapsed={false} title={<FormattedMessage {...messages.title} />}>
      <AsyncDataView
        errorMessage={<FormattedMessage {...messages.error} />}
        loadingMessage={<FormattedMessage {...messages.loading} />}
        result={result}
      >
        {({ host, locked, name, port, source }) => (
          <Message>
            <p>
              <FormattedMessage {...sourceMessages[source]} />
            </p>
            <table className="table is-narrow mt-2">
              <tbody>
                {(
                  [
                    [messages.host, host],
                    [messages.port, port],
                    [messages.name, name],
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
            {locked ? (
              <p>
                <FormattedMessage {...messages.locked} />
              </p>
            ) : null}
          </Message>
        )}
      </AsyncDataView>
    </Collapsible>
  );
}
