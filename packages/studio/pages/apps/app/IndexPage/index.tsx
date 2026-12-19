import { Button, Title, useClickOutside, useToggle } from '@appsemble/react-components';
import { OrganizationPermission } from '@appsemble/types';
import { checkOrganizationRoleOrganizationPermissions, defaultLocale } from '@appsemble/utils';
import axios from 'axios';
import classNames from 'classnames';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { FormattedMessage } from 'react-intl';
import { Link } from 'react-router';

import { AppRatings } from './AppRatings/index.js';
import { AppScreenshots } from './AppScreenshots/index.js';
import styles from './index.module.css';
import { messages } from './messages.js';
import { AppIcon } from '../../../../components/AppIcon/index.js';
import { AppOptionsMenu } from '../../../../components/AppOptionsMenu/index.js';
import { AppShare } from '../../../../components/AppShare/index.js';
import { CardHeaderControl } from '../../../../components/CardHeaderControl/index.js';
import { CloneButton } from '../../../../components/CloneButton/index.js';
import { MarkdownContent } from '../../../../components/MarkdownContent/index.js';
import { ReseedButton } from '../../../../components/ReseedButton/index.js';
import { StarRating } from '../../../../components/StarRating/index.js';
import { useUser } from '../../../../components/UserProvider/index.js';
import { getAppUrl } from '../../../../utils/getAppUrl.js';
import { useApp } from '../index.js';

/**
 * Display a more detailed overview of an individual app.
 */
export function IndexPage(): ReactNode {
  const { app } = useApp();
  const { organizations } = useUser();
  const descriptionToggle = useToggle();

  const [checkedResources, setCheckedResources] = useState(false);
  const [checkedAssets, setCheckedAssets] = useState(false);
  const [checkedScreenshots, setCheckedScreenshots] = useState(false);
  const [checkedReadmes, setCheckedReadmes] = useState(false);
  const [longDescription, setLongDescription] = useState('');

  const checkedResourcesRef = useRef(checkedResources);
  const checkedAssetsRef = useRef(checkedAssets);
  const checkedScreenshotsRef = useRef(checkedScreenshots);
  const checkedReadmesRef = useRef(checkedReadmes);

  checkedResourcesRef.current = checkedResources;
  checkedAssetsRef.current = checkedAssets;
  checkedScreenshotsRef.current = checkedScreenshots;
  checkedReadmesRef.current = checkedReadmes;

  const appLang = app.definition.defaultLanguage || defaultLocale;

  useEffect(() => {
    (async () => {
      if (app.readmeUrl) {
        const { data: readme } = await axios.get(app.readmeUrl);
        setLongDescription(readme);
      }
    })();
  });

  const onCheckedResources = useCallback(() => {
    setCheckedResources((prevChecked) => !prevChecked);
  }, []);

  const onCheckedAssets = useCallback(() => {
    setCheckedAssets((prevChecked) => !prevChecked);
  }, []);

  const onCheckedScreenshots = useCallback(() => {
    setCheckedScreenshots((prevChecked) => !prevChecked);
  }, []);

  const onCheckedReadmes = useCallback(() => {
    setCheckedReadmes((prevChecked) => !prevChecked);
  }, []);

  const onExport = useCallback(async () => {
    const response = await axios.get(
      `/api/apps/${app.id}/export?resources=${checkedResourcesRef.current}&assets=${checkedAssetsRef.current}&screenshots=${checkedScreenshotsRef.current}&readmes=${checkedReadmesRef.current}`,
      {
        responseType: 'blob',
      },
    );

    const url = document.createElement('a');
    url.href = URL.createObjectURL(response.data);
    url.download = `${app.definition.name}_${app.id}.zip`;

    url.click();
  }, [app.id, app.definition.name]);

  const showExport = organizations.some((organization) => organization.id === app.OrganizationId);
  const showExportResources = organizations.some(
    (organization) =>
      organization.id === app.OrganizationId &&
      checkOrganizationRoleOrganizationPermissions(organization.roles, [
        OrganizationPermission.QueryAppResources,
        OrganizationPermission.QueryAppAssets,
      ]),
  );
  const { disable, enabled: showAppShare, toggle } = useToggle();
  const appShareRef = useRef<HTMLDivElement | null>(undefined);
  useClickOutside(appShareRef, disable);

  const showAppShareComponent = useCallback(async () => {
    if ('share' in navigator) {
      try {
        await navigator.share({
          url: window.location.href,
          text: app.definition.description,
          title: `Share app ${app.definition.name}`,
        });
      } catch {
        toggle();
      }
    } else {
      toggle();
    }
  }, [app.definition.name, app.definition.description, toggle]);

  return (
    <main>
      <CardHeaderControl
        controls={
          <>
            <Button
              className="mb-3 ml-4"
              color="primary"
              component="a"
              href={getAppUrl(app.OrganizationId, app.path, app.domain)}
              rel="noopener noreferrer"
              target="_blank"
            >
              <FormattedMessage {...messages.view} />
            </Button>
            <div
              className={`dropdown ${showAppShare ? 'is-active' : ''} is-pulled-right is-right is-justify-content-flex-end`}
              ref={appShareRef}
            >
              <div className="dropdown-trigger">
                <Button
                  className="mb-3 ml-4 dropdown-trigger"
                  color="primary"
                  icon="share"
                  onClick={() => showAppShareComponent()}
                >
                  <FormattedMessage {...messages.shareApp} />
                </Button>
              </div>
              {showAppShare ? (
                <div className="dropdown-menu" role="menu">
                  <AppShare
                    appName={app.definition.name}
                    className="dropdown-content"
                    url={window.location.href}
                  />
                </div>
              ) : null}
            </div>
            <CloneButton app={app} />
            <ReseedButton app={app} />
            {showExport ? (
              <AppOptionsMenu
                app={app}
                checkedAssets={checkedAssets}
                checkedReadmes={checkedReadmes}
                checkedResources={checkedResources}
                checkedScreenshots={checkedScreenshots}
                onCheckedAssets={onCheckedAssets}
                onCheckedReadmes={onCheckedReadmes}
                onCheckedResources={onCheckedResources}
                onCheckedScreenshots={onCheckedScreenshots}
                onExport={onExport}
                showExport={showExport}
                showExportResources={showExportResources}
              />
            ) : null}
          </>
        }
        description={app.messages?.app?.description || app.definition.description}
        details={
          <StarRating
            className="is-inline"
            count={app.rating?.count ?? 0}
            value={app.rating?.average ?? 0}
          />
        }
        icon={<AppIcon app={app} />}
        subtitle={
          <Link to={`../../../organizations/${app.OrganizationId}`}>
            {app.OrganizationName || app.OrganizationId}
          </Link>
        }
        title={
          <>
            {app.messages?.app?.name || app.definition.name}
            {app.demoMode ? (
              <div className="tag is-danger ml-2">
                <FormattedMessage {...messages.demo} />
              </div>
            ) : null}
          </>
        }
      >
        <AppScreenshots />
      </CardHeaderControl>
      {app.readmeUrl ? (
        <div
          className={classNames('card my-3 card-content', {
            [styles.descriptionHidden]: !descriptionToggle.enabled,
          })}
        >
          <Title>
            <FormattedMessage {...messages.description} />
          </Title>
          <Button className={styles.descriptionToggle} onClick={descriptionToggle.toggle}>
            {descriptionToggle.enabled ? (
              <FormattedMessage {...messages.readLess} />
            ) : (
              <FormattedMessage {...messages.readMore} />
            )}
          </Button>
          <MarkdownContent content={longDescription} lang={appLang} />
          <br />
        </div>
      ) : null}
      <AppRatings />
    </main>
  );
}
