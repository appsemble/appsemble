import { getPagePathSegment, remap, type RemapperContext } from '@appsemble/lang-sdk';
import { getAssetUrls } from '@appsemble/web-utils';
import { type ComponentChildren, type VNode } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { Link, useLocation, useParams } from 'wouter-preact';

import styles from './index.module.css';
import { messages } from './messages.js';
import { FormattedMessage } from '../IntlProvider/index.js';
import { Portal } from '../Portal/index.js';
import { SideMenuButton } from '../SideMenu/index.js';
import { getDefaultPageName } from '../../utils/getDefaultPageName.js';
import {
  shouldHideGroupDropdown,
  shouldShowMenu,
  titleBarShowsPageName,
} from '../../utils/layout.js';
import { apiUrl, appId, assetIds, passwordToken } from '../../utils/settings.js';
import { useAppDefinition } from '../AppDefinitionProvider/index.js';
import { useAppMember } from '../AppMemberProvider/index.js';
import { useAppMessages } from '../AppMessagesProvider/index.js';
import { useAppVariables } from '../AppVariablesProvider/index.js';
import { GroupDropdown } from '../GroupDropdown/index.js';
import { usePage } from '../MenuProvider/index.js';
import { ProfileDropdown } from '../ProfileDropdown/index.js';
import { useGridBreakpoints, useGridCss, useIsDesktop } from '../PageGridProvider/index.js';
import { TopNavigation } from '../TopNavigation/index.js';

// Breakpoints the author leaves undefined fall back to a single-row navbar layout so every rendered
// area still has a matching grid slot instead of being orphaned by the generic default template.
const NAVBAR_DEFAULT_LAYOUT_WITH_LOGO = {
  columns: 4,
  template: ['logo name navigation controls'],
};

const NAVBAR_DEFAULT_LAYOUT_WITHOUT_LOGO = {
  columns: 3,
  template: ['name navigation controls'],
};

interface AppBarProps {
  readonly children?: ComponentChildren;

  /**
   * Whether the page renders its name as an H1 of its own, so the title bar shows it as text.
   */
  readonly hasPageHeading?: boolean;
  readonly hideName?: boolean;
}

/**
 * The title bar on the top of the page.
 *
 * This displays the app name,
 */
export function AppBar({ children, hasPageHeading, hideName }: AppBarProps): VNode | null {
  const { definition, demoMode } = useAppDefinition();
  const { appMemberGroups, appMemberInfo, appMemberRoles, appMemberSelectedGroup, isLoggedIn } =
    useAppMember();
  const { getVariable } = useAppVariables();
  const { page } = usePage();
  const { getAppMessage, getMessage } = useAppMessages();
  const { lang: locale } = useParams();
  const [pathname] = useLocation();
  const logoInNavbar = (definition.layout?.logo?.position || 'hidden') === 'navbar';
  const logoUrls = getAssetUrls(
    apiUrl,
    appId,
    definition.layout?.logo?.asset || 'logo',
    assetIds,
    passwordToken,
  );
  const [logoFailed, setLogoFailed] = useState(false);
  const BREAKPOINTS = useGridBreakpoints(definition.layout?.breakpoints);
  const isDesktop = useIsDesktop(definition.layout?.breakpoints);
  const navbarGridClassName = useGridCss({
    BREAKPOINTS,
    classNamePrefix: 'navbar-grid',
    defaultLayout: logoInNavbar
      ? NAVBAR_DEFAULT_LAYOUT_WITH_LOGO
      : NAVBAR_DEFAULT_LAYOUT_WITHOUT_LOGO,
    layout: definition.layout?.navbar,
    spacingProperty: '--appsemble-navbar-grid-spacing-unit',
  });
  const remapperContext = useMemo(
    () =>
      ({
        appId,
        appUrl: window.location.origin,
        url: window.location.href,
        getMessage,
        getVariable,
        appMemberInfo,
        context: { name: page?.name },
        locale,
        group: appMemberSelectedGroup,
      }) as RemapperContext,
    [appMemberInfo, appMemberSelectedGroup, getMessage, getVariable, locale, page],
  );
  const headerTagText = remap(
    definition.layout?.headerTag?.text ?? null,
    {},
    remapperContext,
  ) as string;
  const headerTagHide = remap(definition.layout?.headerTag?.hide ?? null, {}, remapperContext);

  const hideGroupDropdownForMember = shouldHideGroupDropdown(
    definition.layout?.hideGroupDropdown,
    appMemberRoles,
  );

  // `profileDropdown` only lists a page under the profile dropdown; it does not describe how the
  // navbar renders. Fall back to the app navigation so such pages keep the app's navbar layout
  // instead of collapsing into the default single-row bar.
  const pageNavigation = page?.navigation === 'profileDropdown' ? undefined : page?.navigation;
  const navigation = (pageNavigation || definition?.layout?.navigation) ?? 'left-menu';
  const appName = (getAppMessage({ id: 'name' }).format() as string) ?? definition.name;

  const defaultPageName = getDefaultPageName(isLoggedIn, appMemberRoles, definition);
  const displayAppName = (definition?.layout?.titleBarText || 'pageName') === 'appName';

  const pageName = titleBarShowsPageName(definition, hideName) ? children : null;

  if (definition.layout?.hideTitleBar) {
    return null;
  }

  const showMenu = shouldShowMenu(
    definition,
    appMemberRoles,
    appMemberSelectedGroup,
    pathname,
    getAppMessage,
  );
  const topNavigation = navigation === 'top' && showMenu;

  // `layout.stackedHeader` gives the logo its own centered row above the top navigation.
  const stackedTopHeader = topNavigation && definition.layout?.stackedHeader === true;

  const logoNode = logoInNavbar ? (
    <Link to={`/${locale}/${getPagePathSegment({ name: defaultPageName }, getAppMessage)}`}>
      {/* The error handler only tracks loading failures, it doesn't make the image interactive. */}
      {/* eslint-disable-next-line jsx-a11y-x/no-noninteractive-element-interactions */}
      <img
        alt="app-logo"
        className={styles.logo}
        onError={() => setLogoFailed(true)}
        src={logoFailed && logoUrls.fallbackUrl ? logoUrls.fallbackUrl : logoUrls.url}
      />
    </Link>
  ) : null;

  // The page name is the H1 of the page, unless the page renders one of its own. The app name
  // repeats on every page, so it isn't a heading.
  const nameNode =
    pageName && !hasPageHeading ? (
      <h1 className="navbar-item title is-4 mb-0">{pageName}</h1>
    ) : (
      <p className="navbar-item title is-4 mb-0">
        {pageName || (hideName && !displayAppName ? null : appName)}
      </p>
    );

  const headerTagNode =
    headerTagHide || !headerTagText ? null : (
      <span className="tag is-warning is-rounded">{headerTagText}</span>
    );

  const demoNode = demoMode ? (
    <div className="tag is-rounded is-warning mx-1 my-1">
      <FormattedMessage {...messages.demo} />
    </div>
  ) : null;

  const dropdownsNode = (
    <div className="is-flex">
      {appMemberGroups.length && !hideGroupDropdownForMember ? (
        <div className="navbar-end is-flex is-align-items-stretch is-justify-content-flex-end ml-auto">
          <GroupDropdown />
        </div>
      ) : null}
      {definition.layout?.login == null || definition.layout?.login === 'navbar' ? (
        // Below the desktop breakpoint the top navigation menu lists the profile items instead.
        <div
          className={`navbar-end is-flex is-align-items-stretch is-justify-content-flex-end ml-auto ${
            topNavigation && !isDesktop ? 'is-hidden' : ''
          }`}
        >
          <ProfileDropdown />
        </div>
      ) : null}
    </div>
  );

  const navbar = document.getElementsByClassName('navbar')[0];

  if (topNavigation && navbarGridClassName) {
    return (
      <Portal element={navbar}>
        <div className={`${styles.navbarGrid} ${navbarGridClassName}`}>
          {logoNode ? (
            <div className={styles.logoArea} data-grid-area="logo">
              {logoNode}
            </div>
          ) : null}
          <div className={styles.nameArea} data-grid-area="name">
            {nameNode}
            {headerTagNode}
          </div>
          <div data-grid-area="navigation">
            <TopNavigation />
          </div>
          <div className={styles.controlsArea} data-grid-area="controls">
            {demoNode}
            {dropdownsNode}
          </div>
        </div>
      </Portal>
    );
  }

  if (stackedTopHeader) {
    return (
      <Portal element={navbar}>
        <div className={`${styles.brandColumn} is-flex is-flex-direction-column is-flex-grow-1`}>
          {logoNode ? (
            <div
              className={`${styles.brandRow} is-flex is-align-items-center is-justify-content-center py-2`}
            >
              {logoNode}
            </div>
          ) : null}
          <div
            className={`${styles.navRow} is-flex is-align-items-center is-justify-content-space-between`}
          >
            <div className="is-flex is-align-items-center">
              {nameNode}
              {headerTagNode}
            </div>
            <div className={`${styles.navEnd} is-flex is-align-items-center`}>
              <TopNavigation />
              {demoNode}
              {dropdownsNode}
            </div>
          </div>
        </div>
      </Portal>
    );
  }

  return (
    <Portal element={navbar}>
      <div className="is-flex is-justify-content-space-between is-flex-grow-1">
        {navigation === 'left-menu' && showMenu ? (
          <div className="navbar-brand">
            <span>
              <SideMenuButton />
            </span>
          </div>
        ) : null}
        <div className="navbar-brand is-inline-flex is-flex-grow-1">
          {logoNode}
          {nameNode}
          {headerTagNode}
        </div>
        {topNavigation ? <TopNavigation /> : null}
        {demoNode}
        {dropdownsNode}
      </div>
    </Portal>
  );
}
