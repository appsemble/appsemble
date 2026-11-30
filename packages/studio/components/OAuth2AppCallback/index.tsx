import { Loader, useQuery } from '@appsemble/react-components';
import { timezone } from '@appsemble/web-utils';
import axios from 'axios';
import { type ReactNode, useEffect } from 'react';

import { type ExtendedOAuth2State } from '../../types.js';
import { oauth2Redirect } from '../../utils/oauth2Utils.js';

interface OAuth2AppCallbackProps {
  readonly session: ExtendedOAuth2State;
}

export function OAuth2AppCallback({ session }: OAuth2AppCallbackProps): ReactNode {
  const qs = useQuery();

  useEffect(() => {
    const code = qs.get('code');
    const state = qs.get('state');
    const error = state === session.state ? qs.get('error') : 'invalid_request';
    const appRequest = new URLSearchParams(session.appRequest);

    if (error) {
      oauth2Redirect(appRequest, { error });
      return;
    }
    const [, appId] = appRequest.get('client_id').split(':');
    const inherited = session.id === 'inherited';

    axios
      .post<Record<string, string>>(
        inherited
          ? `/api/apps/${appId}/login-provider/verify`
          : `/api/apps/${appId}/secrets/oauth2/${session.id}/verify`,
        {
          code,
          scope: appRequest.get('scope'),
          redirectUri: appRequest.get('redirect_uri'),
          timezone,
          ...(inherited ? { state, iss: qs.get('iss') ?? undefined } : {}),
        },
      )
      .then(({ data }) => oauth2Redirect(appRequest, data))
      .catch((err) => {
        if (!axios.isAxiosError(err) || err.response.status >= 500) {
          return oauth2Redirect(appRequest, { error: 'server_error' });
        }
        // A rejected login may carry the parameters to send to the app: the existing account to
        // link on a conflict, or the OAuth2 error of a login that matches no app role.
        return oauth2Redirect(appRequest, err.response.data.data ?? { error: 'invalid_request' });
      });
  }, [qs, session]);

  return <Loader />;
}
