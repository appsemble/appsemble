import { IconButton, InputField, useCombinedRefs } from '@appsemble/react-components';
import axios from 'axios';
import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';

import { messages } from './messages.js';

interface SecretFieldProps {
  readonly appId: number;
  readonly secretId: string;
}

export const SecretField = forwardRef<HTMLInputElement, SecretFieldProps>((props, ref) => {
  const inputRef = useRef<HTMLInputElement>(undefined);
  const { appId, secretId } = props;
  const [visible, setVisible] = useState(false);
  const [value, setValue] = useState('');
  const { formatMessage } = useIntl();

  useEffect(() => {
    (async () => {
      // Not SSRF: client-side relative URL to same-origin API, parameters are from application state
      // nosemgrep: nodejs_scan.javascript-ssrf-rule-node_ssrf
      const { data } = await axios.get(`/api/apps/${appId}/secrets/webhook/${secretId}`);
      setValue(data.secret);
    })();
  }, [appId, secretId]);

  const toggle = useCallback(() => {
    setVisible(!visible);
    inputRef.current?.focus();
  }, [visible]);

  const combinedRef = useCombinedRefs(ref, inputRef);

  return (
    <InputField
      aria-label={formatMessage(messages.modalTitle)}
      control={
        <IconButton
          aria-label={
            visible ? formatMessage(messages.hideSecret) : formatMessage(messages.showSecret)
          }
          icon={visible ? 'eye-slash' : 'eye'}
          onClick={toggle}
        />
      }
      icon="unlock"
      onChange={() => null}
      ref={combinedRef}
      type={visible ? 'text' : 'password'}
      value={value}
    />
  );
});
