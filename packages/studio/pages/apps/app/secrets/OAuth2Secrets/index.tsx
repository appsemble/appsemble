import { Button, useData, useToggle } from '@appsemble/react-components';
import { type AppOAuth2Secret } from '@appsemble/types';
import axios from 'axios';
import { type ReactNode, useCallback } from 'react';
import { FormattedMessage } from 'react-intl';

import {
  type AppLoginProviderSettings,
  InheritedLoginProvider,
} from './InheritedLoginProvider/index.js';
import { messages } from './messages.js';
import { OAuth2Modal } from './OAuth2Modal/index.js';
import { OAuth2SecretItem } from './OAuth2SecretItem/index.js';
import { AsyncDataView } from '../../../../../components/AsyncDataView/index.js';
import { HeaderControl } from '../../../../../components/HeaderControl/index.js';
import { useApp } from '../../index.js';

const initialSecret: AppOAuth2Secret = {
  authorizationUrl: '',
  clientId: '',
  clientSecret: '',
  icon: 'user',
  name: '',
  scope: 'email openid profile',
  tokenUrl: '',
  remapper: undefined,
};

/**
 * Render a CRUD interface for managing OAuth2 secrets.
 */
export function OAuth2Secrets(): ReactNode {
  const { app, refreshWarnings } = useApp();
  const modal = useToggle();

  const result = useData<AppOAuth2Secret[]>(`/api/apps/${app.id}/secrets/oauth2`);
  const { refresh: refreshSecrets, setData: setSecrets } = result;
  const { data: loginProvider, refresh: refreshLoginProvider } = useData<AppLoginProviderSettings>(
    `/api/apps/${app.id}/login-provider`,
  );

  const onUpdated = useCallback(
    (newSecret: AppOAuth2Secret, oldSecret: AppOAuth2Secret) => {
      setSecrets((secrets) => secrets.map((s) => (s === oldSecret ? newSecret : s)));
      refreshWarnings();
      refreshLoginProvider();
    },
    [refreshLoginProvider, refreshWarnings, setSecrets],
  );

  const create = useCallback(
    async ({ remapper, roleMappings, scope, ...values }: AppOAuth2Secret) => {
      const { data } = await axios.post<AppOAuth2Secret>(`/api/apps/${app.id}/secrets/oauth2`, {
        ...values,
        remapper: remapper || undefined,
        roleMappings: roleMappings ?? undefined,
        scope: [].concat(scope).sort().join(' '),
      });
      modal.disable();
      setSecrets((secrets) => [...secrets, data]);
      refreshLoginProvider();
    },
    [app, modal, refreshLoginProvider, setSecrets],
  );

  const onDeleted = useCallback(
    (secret: AppOAuth2Secret) => {
      setSecrets((secrets) => secrets.filter((s) => s.id !== secret.id));
      refreshWarnings();
      refreshLoginProvider();
    },
    [refreshLoginProvider, refreshWarnings, setSecrets],
  );

  const onReverted = useCallback(() => {
    refreshSecrets();
    refreshLoginProvider();
  }, [refreshLoginProvider, refreshSecrets]);

  return (
    <div className="mb-3">
      <HeaderControl
        control={
          <Button
            disabled={app.locked !== 'unlocked' || loginProvider?.setting?.locked}
            icon="plus"
            onClick={modal.enable}
          >
            <FormattedMessage {...messages.addNew} />
          </Button>
        }
        size={4}
      >
        <FormattedMessage {...messages.title} />
      </HeaderControl>
      {loginProvider?.inherited && result.data ? (
        <InheritedLoginProvider
          hasOwnSecrets={result.data.length > 0}
          onReverted={onReverted}
          settings={{ ...loginProvider, inherited: loginProvider.inherited }}
        />
      ) : null}
      <AsyncDataView
        emptyMessage={<FormattedMessage {...messages.noSecrets} />}
        errorMessage={<FormattedMessage {...messages.error} />}
        loadingMessage={<FormattedMessage {...messages.loading} />}
        result={result}
      >
        {(secrets) => (
          <ul>
            {secrets.map((secret) => (
              <OAuth2SecretItem
                key={secret.id}
                onDeleted={onDeleted}
                onUpdated={onUpdated}
                secret={secret}
              />
            ))}
          </ul>
        )}
      </AsyncDataView>
      <OAuth2Modal onSubmit={create} secret={initialSecret} toggle={modal} />
    </div>
  );
}
