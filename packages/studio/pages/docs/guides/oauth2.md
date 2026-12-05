# OAuth2

Appsemble supports login using third party OAuth2 providers. Appsemble uses the authorization code
flow which is the most commonly supported and most secure flow. Examples of supporting providers are
Facebook, Google, GitHub, GitLab and Microsoft, but your organization may be a compliant OAuth2
provider as well.

## Table of Contents

- [OpenID](#openid)
- [Inherited login provider](#inherited-login-provider)
  - [App members](#app-members)
  - [Locked login provider](#locked-login-provider)
  - [Issuer change](#issuer-change)
- [Configuration](#configuration)
- [Testing the configuration](#testing-the-configuration)
- [Login flow](#login-flow)

## OpenID

OpenID is an extension on the OAuth2 authorization code flow which allows access to certain user
related properties in a standardized way. Appsemble uses some of its functionalities.

- **ID token**: ID tokens represent user information in a standardized way. Appsemble tries to
  extract user information from this, if they are present.
- **User info endpoint**: The user information endpoint is an alternative way to get user
  information. Appsemble tries to fetch user information from here if the ID token isn’t present or
  lacks certain information.
- **Scopes**: The default scope is set to `email`, `openid` and `profile`. This matches the required
  scope to perform a login as defined by OpenID specification.

## Inherited login provider

An app can inherit an OpenID Connect login provider from its organization or from the Appsemble
installation, which a system administrator sets up as described in
[Inherited app settings](../deployment/app-settings.md#setting-groups). An app without a complete
OAuth2 secret of its own shows one login button for the inherited provider. An OAuth2 secret is
complete once it has a client secret, so an app with only incomplete OAuth2 secrets keeps the
inherited login button.

In the Studio, select your app, then **Secrets**, then find the **OAuth2** segment. It shows which
provider the app uses, whether it comes from the organization or the installation and whether it is
locked, with its name, issuer, client ID, scope and group claim, but never its client secret. Define
the app's **Role mappings** for the inherited provider there. They map the groups in the group claim
to app roles, as for an OAuth2 secret of the app. Once role mappings exist, users without a matching
group cannot log in. An app whose OAuth2 secrets have role mappings refuses logins through the
inherited provider until it has role mappings for that provider, also under a lock or while the
OAuth2 secrets lack a client secret.

A complete OAuth2 secret of the app takes precedence over the inherited provider, unless the
provider is locked. To return to the inherited provider, click the button that names it, such as
**Use the login provider of the organization**. This deletes all OAuth2 secrets of the app.

### App members

App members are identified by the issuer and the subject of the provider. A member who logged in
through an OAuth2 secret of the app whose token URL is the token endpoint of the inherited provider
keeps their app account at their first login through the inherited provider, if the provider gives
them the same subject. The subject is the same for the same client, but providers with a subject per
client, such as Microsoft Entra ID, give another client a different subject. Deleting an OAuth2
secret of the app keeps these members the same way.

The [security policy](../app/security.md#security-definition) of the app, `security.default.policy`,
decides which new users the inherited provider admits:

- `everyone` admits new users.
- `organization` admits users who are logged in to the Studio as a member of the app's organization.
- `invite` admits no new users.

A user whose email address belongs to an app member, such as an invited member, is asked to link the
accounts: they log in once with another login method of that member. Linking requires an email
address that the inherited provider verified. Once linked, the user logs in through the inherited
provider directly. If the system administrator sets `trustEmail` for the provider, the accounts are
linked without asking: a user whose verified email address belongs to an app member who verified it
too logs in as that member. This also keeps the members whom the provider gives another subject,
such as after an issuer change or with a subject per client.

### Locked login provider

The system administrator can lock the inherited provider for every app of an organization or of the
installation. The **OAuth2** segment then says so, the Studio refuses to create or update OAuth2
secrets, and the app logs users in through the inherited provider. The OAuth2 secrets of the app
stay stored, unused, and work again once the provider is unlocked. A lock also turns off the other
login methods of the app: the password login, the Appsemble OAuth2 login and its SAML secrets.

### Issuer change

When the system administrator changes the issuer of the inherited provider, the identities of the
old issuer stay but are not used. At the first login through the new issuer, the rules of
[App members](#app-members) apply: a member who logged in through an OAuth2 secret at the token
endpoint of the new issuer keeps their app account, a user whose email address belongs to an app
member is asked to link the accounts, and the security policy decides about other users. A member
whose only login method was the old issuer cannot link, unless the provider has `trustEmail`. Remove
that app member to let the user start with a new app account.

## Configuration

The following properties can be filled in without restrictions. Use values that best match your app.

- **Name**: The name that will be displayed on the login button.
- **Icon**: A Font Awesome icon. A list of available icons can be found
  [here](https://fontawesome.com/icons?m=free). This may also be an `icon:<key>` reference to a
  [custom icon](custom-icons.md) of the app.

The following values depend on the OAuth2 provider that is being configured.

- **Redirect URL**: The user will be redirected to this URL to allow where they allow Appsemble to
  log them in. Typically this value is documented in the documentation for the OAuth2 provider.
- **Token URL**: This is where Appsemble requests access tokens which are then used to communicate
  with the third party servers. Typically this value is documented in the documentation for the
  OAuth2 provider.
- **User info URL**: The user info URL is the URL from which user information is fetched. See
  [OpenID](#OpenID) for more information.
- **Client ID**: This ID identifies Appsemble as a client for the third party system. It should be
  generated by the authorization provider. Sometimes this is also called **app ID**.
- **Client Secret**: This proves the authenticity of Appsemble when it authenticates itself. This is
  typically generated together with the client ID. Sometimes this is also called **app secret**.
  Appsemble never shows a saved client secret. To change other settings, leave the field empty to
  keep the stored secret; enter a new value to replace it. The client secret is sent to the token
  URL, so changing the token URL requires entering the client secret again.
- **Scope**: The scope represents the permissions Appsemble requires to login the user. For OpenID
  compliant providers just leave the defaults.

When registering Appsemble as a client make sure to set the redirect URI (often called callback URL)
to `/callback` in Appsemble Studio. For example, if Appsemble Studio is running on
<https://appsemble.app> the redirect URI should be set to <https://appsemble.app/callback>.

If this has been configured the login button for your app will show a new login button for this
provider.

## Testing the configuration

The OAuth2 secret settings in Appsemble Studio have two buttons to test the settings in the form.
They test unsaved changes too. Saving never depends on a test, so a provider that is down does not
stop you from saving. If the client secret is left empty, the tests use the saved client secret, but
only with the saved token URL.

**Test connection** makes the requests a login makes from the Appsemble server, with the same
network restrictions. It lists the outcome of each check:

- **Authorization URL**, **Token URL** and **User info URL**: Whether the server can reach them. A
  failure names the cause, such as a private address the server may not connect to, an untrusted
  certificate, a timeout or an HTTP error status. Browsers open the authorization URL, so a failure
  there is only a warning.
- **Client ID and secret**: The server requests a token with a made-up authorization code. A
  provider that rejects the client, typically with `invalid_client`, does not know the client ID or
  secret. A provider that only rejects the code, with `invalid_grant`, accepted them. Other answers
  are shown as the provider sent them.
- **OpenID Connect discovery**: For authorization URLs of known providers, such as Keycloak and
  Microsoft Entra ID, whether the URLs match the discovery document of the provider.
- **Scope**: Whether the scope requests `groups` when role mappings are configured. Some providers
  add the groups claim without this scope, so this is a hint.

**Try login** opens a login with the provider in a new window. After you log in, Studio shows the
claims of the ID token, the access token and the user info response, the groups found, and the app
roles the role mappings give the user. If no role matches, the user can’t log in to the app. A test
login does not log anyone in to the app and creates no app member.

## Login flow

The following diagram describes the login flow to Appsemble apps using third party OAuth2 providers.

```mermaid
sequenceDiagram
  participant App
  participant Appsemble Studio
  participant Provider
  Note right of App: User presses login button
  App->>Appsemble Studio: User is redirected
  Note right of Appsemble Studio: Studio prepares user login
  Appsemble Studio->>+Provider: User is redirected
  Provider->>-Appsemble Studio: User is returned with provider login code
  Note right of Provider: User approves login
  rect hsla(30, 30%, 30%, 0.5)
    Note over Appsemble Studio,Provider: This happens below the surface.
    Appsemble Studio-->>Provider: Get provider token and user info
    Provider-->>Appsemble Studio: Return provider token and user info
    Note right of Appsemble Studio: The logged in Appsemble account is linked<br/>if available, else a new account is created.
  end
  Appsemble Studio->>App: User is returned with Appsemble login code
  rect hsla(30, 30%, 30%, 0.5)
    Note over App,Appsemble Studio: This happens below the surface.
    App-->>Appsemble Studio: Get Appsemble token
    Appsemble Studio-->>App: Return Appsemble token
  end
  Note right of App: The user is now logged in.
```

Note that user accounts are always linked to Appsemble. This allows for assigning user roles within
an app or organization. The step in the login flow where the user gets redirected to the Appsemble
Studio should be fast enough for users to not notice this technical detail.
