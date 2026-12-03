import { Button, Message } from '@appsemble/preact-components';
import { type VNode } from 'preact';
import { useCallback, useMemo, useRef } from 'preact/hooks';
import { useParams } from 'wouter-preact';

import { messages } from './messages.js';
import { FormattedMessage, useIntl } from '../IntlProvider/index.js';
import { supportedLanguages } from '../../utils/settings.js';

export function LanguageUnsupportedBanner(): VNode | null {
  const { lang } = useParams();
  const { formatMessage } = useIntl();
  const supportedLanguagesString = supportedLanguages?.join(', ');
  const divRef = useRef<HTMLDivElement>(null);
  const onClickDismiss = useCallback(() => {
    localStorage.setItem(`dismissedBanner-${lang}`, 'true');
    window.location.reload();
  }, [lang]);
  const dismissedBanner = useMemo(
    () => localStorage.getItem(`dismissedBanner-${lang}`) === 'true',
    [lang],
  );
  return dismissedBanner || supportedLanguages?.includes(lang!) ? null : (
    <Message color="warning">
      <div className="is-flex is-justify-content-space-between is-align-items-center" ref={divRef}>
        <span>
          <FormattedMessage
            values={{ lang, supportedLanguages: supportedLanguagesString }}
            {...messages.notSupported}
          />
        </span>
        <Button
          aria-label={formatMessage(messages.close)}
          icon="xmark"
          iconSize="small"
          onClick={onClickDismiss}
        />
      </div>
    </Message>
  );
}
