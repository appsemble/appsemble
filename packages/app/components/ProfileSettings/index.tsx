import {
  Button,
  FileUpload,
  FormButtons,
  Icon,
  Option,
  SelectField,
  SimpleForm,
  SimpleFormError,
  SimpleFormField,
  SimpleSubmit,
  Table,
} from '@appsemble/preact-components';
import { emailPattern, getLanguageDisplayName } from '@appsemble/utils';
import axios from 'axios';
import { type VNode } from 'preact';
import { useCallback, useMemo, useState } from 'preact/hooks';
import { useLocation, useParams } from 'wouter-preact';

import { messages } from './messages.js';
import { PicturePreview } from './PicturePreview/index.js';
import { BreachedPasswordSimpleFormError } from '../BreachedPasswordSimpleFormError/index.js';
import { FormattedMessage, useIntl } from '../IntlProvider/index.js';
import { useMessages } from '../MessagesProvider/index.js';
import { PasswordField } from '../PasswordField/index.js';
import { Title } from '../Title/index.js';
import { WebcamImageUpload } from '../WebcamImageUpload/index.js';
import { apiUrl, appId, demoMode, languages, supportedLanguages } from '../../utils/settings.js';
import { useAppDefinition } from '../AppDefinitionProvider/index.js';
import { useAppMember } from '../AppMemberProvider/index.js';
import { ResendVerificationButton } from '../ResendVerificationButton/index.js';
import { TotpSettings } from '../TotpSettings/index.js';

const DEFAULT_IMAGE_PREFIX = 'https://www.gravatar.com/avatar/';

export function ProfileSettings(): VNode | null {
  const { formatMessage } = useIntl();
  const { appMemberInfo, setAppMemberInfo } = useAppMember();
  const { definition } = useAppDefinition();
  const push = useMessages();
  const [pictureCamera, setPictureCamera] = useState<Blob | null>(null);
  const [, navigate] = useLocation();
  const { lang } = useParams<{ lang: string }>();
  const enabledSettings = definition.layout?.enabledSettings;

  const preferredLanguage =
    appMemberInfo.locale || localStorage.getItem('preferredLanguage') || lang;

  const hasPicture = useMemo(
    () => Boolean(appMemberInfo.picture && !appMemberInfo.picture.startsWith(DEFAULT_IMAGE_PREFIX)),
    [appMemberInfo.picture],
  );

  const onCapture = useCallback(
    (data: Blob) => {
      setPictureCamera(data);
    },
    [setPictureCamera],
  );
  const onSaveProfile = useCallback(
    async (values: { name: string; picture: File; locale: string }) => {
      const formData = new FormData();
      formData.append('name', values.name);
      formData.append('locale', values.locale);

      if ((values.picture as unknown as string) === '') {
        formData.append('picture', '');
      }

      if (values.picture) {
        formData.append('picture', values.picture);
      } else if (pictureCamera) {
        formData.append('picture', pictureCamera);
      }

      const { data } = await axios.patch<{
        name: string;
        picture: string;
        locale: string;
      }>(`${apiUrl}/api/apps/${appId}/members/current`, formData);
      setAppMemberInfo({
        ...appMemberInfo,
        name: data.name,
        picture: data.picture,
        locale: data.locale,
      });
      localStorage.setItem('preferredLanguage', data.locale);
      push({ body: formatMessage(messages.submitSuccess), color: 'success' });
      navigate(`/${data.locale ?? lang}/Settings`, { replace: true });
    },
    [formatMessage, lang, navigate, push, pictureCamera, setAppMemberInfo, appMemberInfo],
  );

  const onChangePassword = useCallback(
    async (values: { newPassword: string; currentPassword: string }) => {
      await axios.patch(`${apiUrl}/api/apps/${appId}/auth/email/password`, values);
      window.location.reload();
    },
    [],
  );

  const onChangeEmail = useCallback(
    async (values: { email: string }) => {
      try {
        await axios.post(`${apiUrl}/api/apps/${appId}/auth/email/new-email`, values);
        push({ body: formatMessage(messages.emailSuccess), color: 'success' });
      } catch {
        push({ body: formatMessage(messages.emailError), color: 'danger' });
      }
    },
    [formatMessage, push],
  );

  const onClickDeleteEmail = useCallback(async () => {
    await axios.delete(`${apiUrl}/api/apps/${appId}/auth/email/unverified`, {
      params: {
        email: appMemberInfo.unverifiedEmail,
      },
    });
  }, [appMemberInfo]);

  const onRemoveProfilePicture = useCallback(() => {
    setAppMemberInfo({
      ...appMemberInfo,
      picture: undefined,
    });
  }, [setAppMemberInfo, appMemberInfo]);

  return enabledSettings?.length ? (
    <>
      <SimpleForm
        defaultValues={{
          name: appMemberInfo?.name || '',
          // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
          picture: null,
          locale: preferredLanguage,
        }}
        onSubmit={onSaveProfile}
      >
        <SimpleFormError>{() => <FormattedMessage {...messages.submitError} />}</SimpleFormError>
        {enabledSettings.includes('name') ? (
          <SimpleFormField
            help={<FormattedMessage {...messages.displayNameHelp} />}
            icon="user"
            label={<FormattedMessage {...messages.displayName} />}
            name="name"
            placeholder={formatMessage(messages.displayName)}
          />
        ) : null}
        {definition.members?.phoneNumber?.enable && enabledSettings.includes('phoneNumber') ? (
          <SimpleFormField
            icon="phone"
            label={<FormattedMessage {...messages.phoneNumber} />}
            name="phoneNumber"
            placeholder={formatMessage(messages.phoneNumber)}
          />
        ) : null}
        {enabledSettings.includes('picture') ? (
          <SimpleFormField
            accept="image/jpeg, image/png, image/tiff, image/webp"
            component={FileUpload}
            fileButtonLabel={<FormattedMessage {...messages.picture} />}
            fileLabel={<FormattedMessage {...messages.selectFile} />}
            handleRemove={onRemoveProfilePicture}
            hasPicture={hasPicture}
            help={<FormattedMessage {...messages.pictureDescription} />}
            label={<FormattedMessage {...messages.picture} />}
            name="picture"
            preview={
              // @ts-expect-error 2322 null is not assignable to type (strictNullChecks)
              <PicturePreview pictureCamera={pictureCamera} pictureUrl={appMemberInfo?.picture} />
            }
          />
        ) : null}
        {enabledSettings.includes('picture') ? (
          <SimpleFormField
            clickButtonAriaLabel={formatMessage(messages.camera)}
            clickButtonLabel={<Icon icon="camera" size="large" />}
            component={WebcamImageUpload}
            help={<FormattedMessage {...messages.clickDescription} />}
            onCapture={onCapture}
            value={pictureCamera}
            videoButtonLabel={<FormattedMessage {...messages.clickPicture} />}
          />
        ) : null}
        {enabledSettings.includes('languages') ? (
          <SimpleFormField
            component={SelectField}
            help={<FormattedMessage {...messages.languageDescription} />}
            icon="language"
            label={<FormattedMessage {...messages.languageLabel} />}
            name="locale"
          >
            {languages.map((language) => (
              <Option key={language} value={language}>
                {supportedLanguages.includes(language)
                  ? `${getLanguageDisplayName(language)} (${formatMessage(messages.supported)})`
                  : getLanguageDisplayName(language)}
              </Option>
            ))}
          </SimpleFormField>
        ) : null}
        <FormButtons>
          <SimpleSubmit>
            <FormattedMessage {...messages.saveProfile} />
          </SimpleSubmit>
        </FormButtons>
      </SimpleForm>
      {demoMode ? null : (
        <section>
          {enabledSettings.includes('password') ? (
            <section>
              <Title size={4}>
                <FormattedMessage {...messages.changePassword} />
              </Title>
              <SimpleForm
                defaultValues={{ currentPassword: '', newPassword: '' }}
                onSubmit={onChangePassword}
              >
                <BreachedPasswordSimpleFormError>
                  {() => <FormattedMessage {...messages.submitError} />}
                </BreachedPasswordSimpleFormError>
                <SimpleFormField
                  component={PasswordField}
                  label={<FormattedMessage {...messages.oldPassword} />}
                  name="currentPassword"
                  required
                />
                <SimpleFormField
                  autoComplete="new-password"
                  component={PasswordField}
                  label={<FormattedMessage {...messages.newPassword} />}
                  name="newPassword"
                  required
                />
                <FormButtons>
                  <SimpleSubmit>
                    <FormattedMessage {...messages.saveProfile} />
                  </SimpleSubmit>
                </FormButtons>
              </SimpleForm>
            </section>
          ) : null}
          <TotpSettings />
          <section>
            {enabledSettings.includes('email') ? (
              <section>
                {appMemberInfo.unverifiedEmail ? null : (
                  <section>
                    <Title size={4}>
                      <FormattedMessage {...messages.changeEmail} />
                    </Title>
                    <SimpleForm defaultValues={{ email: '' }} onSubmit={onChangeEmail}>
                      <SimpleFormField
                        label={<FormattedMessage {...messages.email} />}
                        name="email"
                        pattern={emailPattern}
                        type="email"
                        validityMessages={{
                          typeMismatch: <FormattedMessage {...messages.emailInvalid} />,
                          patternMismatch: <FormattedMessage {...messages.emailInvalid} />,
                        }}
                      />
                      <SimpleSubmit>
                        <FormattedMessage {...messages.changeEmail} />
                      </SimpleSubmit>
                    </SimpleForm>
                  </section>
                )}
                <section>
                  <Table>
                    <thead>
                      <tr>
                        <th>
                          <FormattedMessage {...messages.email} />
                        </th>
                        <th className="has-text-right">
                          <FormattedMessage {...messages.actions} />
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>
                          {appMemberInfo.email}
                          <span className="tag is-primary ml-1">
                            <FormattedMessage {...messages.verified} />
                          </span>
                        </td>
                        {appMemberInfo.email_verified ? (
                          <td />
                        ) : (
                          <td>
                            <ResendVerificationButton />
                          </td>
                        )}
                      </tr>
                      {appMemberInfo.unverifiedEmail ? (
                        <tr>
                          <td>{appMemberInfo.unverifiedEmail}</td>
                          <td>
                            <span className="is-pulled-right is-right is-inline-block">
                              <ResendVerificationButton />
                              <Button
                                aria-label={formatMessage(messages.deleteEmail)}
                                color="danger"
                                icon="trash-can"
                                onClick={onClickDeleteEmail}
                              />
                            </span>
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </Table>
                </section>
              </section>
            ) : null}
          </section>
        </section>
      )}
    </>
  ) : null;
}
