import { getRouteSegment } from '@appsemble/lang-sdk';
import { Button } from '@appsemble/preact-components';
import { type VNode } from 'preact';
import { Link, useParams } from 'wouter-preact';

import { messages } from './messages.js';
import { useLocationString } from '../../utils/useLocationString.js';
import { useAppMember } from '../AppMemberProvider/index.js';
import { useAppMessages } from '../AppMessagesProvider/index.js';
import { BuiltinPage } from '../BuiltinPage/index.js';
import { FormattedMessage } from '../IntlProvider/index.js';

/**
 * Ask an app member whose session the server refused to log in again, or to continue as a guest.
 */
export function SessionRefused(): VNode {
  const { logout } = useAppMember();
  const { getAppMessage } = useAppMessages();
  const { lang } = useParams<{ lang: string }>();
  const redirect = useLocationString();

  return (
    <BuiltinPage narrow page="page-error" showTitle state="session-refused" title={messages.title}>
      <p>
        <FormattedMessage {...messages.description} />
      </p>
      <div className="buttons mt-4">
        <Button
          color="primary"
          component={Link}
          to={`/${lang}/${getRouteSegment('Login', getAppMessage)}?${new URLSearchParams({ redirect })}`}
        >
          <FormattedMessage {...messages.login} />
        </Button>
        <Button onClick={logout}>
          <FormattedMessage {...messages.guest} />
        </Button>
      </div>
    </BuiltinPage>
  );
}
