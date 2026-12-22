import {
  Button,
  FormButtons,
  Message,
  SimpleForm,
  SimpleFormError,
  SimpleFormField,
  SimpleSubmit,
} from '@appsemble/preact-components';
import axios from 'axios';
import { type VNode } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';

import { messages } from './messages.js';
import { FormOutput } from '../FormOutput/index.js';
import { FormattedMessage, useIntl } from '../IntlProvider/index.js';
import { useMessages } from '../MessagesProvider/index.js';
import { QRCode } from '../QRCode/index.js';
import { Title } from '../Title/index.js';
import { apiUrl, appId } from '../../utils/settings.js';

interface SetupResponse {
  secret: string;
  otpauthUrl: string;
}

interface TotpSetupProps {
  /**
   * Verify the enrollment code and complete the pending login.
   */
  readonly onComplete: (token: string) => Promise<void>;
  readonly onCancel: () => void;
  readonly isRequired?: boolean;

  /**
   * The pending TOTP token from the first login step.
   *
   * Used when the app member is in the login flow and hasn’t fully authenticated yet.
   */
  readonly totpToken?: string;
}

export function TotpSetup({
  isRequired = false,
  onCancel,
  onComplete,
  totpToken,
}: TotpSetupProps): VNode {
  const { formatMessage } = useIntl();
  const push = useMessages();
  const [setupData, setSetupData] = useState<SetupResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const startSetup = async (): Promise<void> => {
      try {
        const { data } = await axios.post<SetupResponse>(
          `${apiUrl}/api/apps/${appId}/auth/totp/setup`,
          totpToken ? { totpToken } : undefined,
        );
        setSetupData(data);
        setIsLoading(false);
      } catch {
        setError(formatMessage(messages.setupError));
        setIsLoading(false);
      }
    };

    startSetup();
  }, [formatMessage, totpToken]);

  const onVerifySetup = useCallback(
    async (values: { token: string }) => {
      await onComplete(values.token);
      push({ body: formatMessage(messages.setupSuccess), color: 'success' });
    },
    [formatMessage, onComplete, push],
  );

  if (isLoading) {
    return (
      <div className="box">
        <Title size={4}>
          <FormattedMessage {...messages.title} />
        </Title>
        <p>
          <FormattedMessage {...messages.loading} />
        </p>
      </div>
    );
  }

  if (error || !setupData) {
    return (
      <div className="box">
        <Title size={4}>
          <FormattedMessage {...messages.title} />
        </Title>
        <Message color="danger">{error || formatMessage(messages.setupError)}</Message>
        <Button onClick={onCancel}>
          <FormattedMessage {...messages.cancelButton} />
        </Button>
      </div>
    );
  }

  return (
    <div className="box">
      <Title size={4}>
        <FormattedMessage {...messages.title} />
      </Title>
      {isRequired ? (
        <Message color="warning">
          <FormattedMessage {...messages.requiredNotice} />
        </Message>
      ) : null}
      <p className="mb-4">
        <FormattedMessage {...messages.description} />
      </p>
      <div className="has-text-centered mb-4">
        <QRCode size={200} value={setupData.otpauthUrl} />
      </div>
      <FormOutput
        copyErrorMessage={formatMessage(messages.copyError)}
        copySuccessMessage={formatMessage(messages.copiedToClipboard)}
        label={<FormattedMessage {...messages.secretKey} />}
        name="secret"
        value={setupData.secret}
      />
      <SimpleForm defaultValues={{ token: '' }} onSubmit={onVerifySetup}>
        <SimpleFormError>{() => <FormattedMessage {...messages.verifyError} />}</SimpleFormError>
        <SimpleFormField
          autoComplete="one-time-code"
          icon="key"
          inputMode="numeric"
          label={<FormattedMessage {...messages.verifyCode} />}
          maxLength={6}
          minLength={6}
          name="token"
          pattern="[0-9]{6}"
          placeholder={formatMessage(messages.verifyCodePlaceholder)}
          required
        />
        <FormButtons>
          <Button onClick={onCancel}>
            <FormattedMessage {...messages.cancelButton} />
          </Button>
          <SimpleSubmit>
            <FormattedMessage {...messages.verifyButton} />
          </SimpleSubmit>
        </FormButtons>
      </SimpleForm>
    </div>
  );
}
