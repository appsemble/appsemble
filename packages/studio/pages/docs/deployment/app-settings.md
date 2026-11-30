# Inherited app settings

Some settings are the same for nearly every app of an installation, such as the SMTP server that
sends app emails or the login provider of app members. Apps inherit these settings, so a system
administrator configures them once for all apps.

## Table of contents

- [Levels](#levels)
- [Setting groups](#setting-groups)
- [Configuration](#configuration)
- [Server values](#server-values)
- [Organization values](#organization-values)
- [App values](#app-values)

## Levels

A setting is resolved at three levels.

| Level        | Set by               | Where                                                   |
| ------------ | -------------------- | ------------------------------------------------------- |
| Server       | System administrator | The command `configure-app-settings`, or the Helm chart |
| Organization | System administrator | The command `configure-app-settings`, or the Helm chart |
| App          | App developer        | Studio, per app                                         |

An app uses its own value, else the value of its organization, else the value of the server. A
system administrator can lock a group at the server or organization level, and a locked level wins
over the levels below it: an app cannot get a value of its own, and the server ignores app values
stored before the lock. Once the level is unlocked, the app uses its stored value again.

A level always replaces a whole setting group, never single fields. For example, an SMTP password
always comes from the same level as its user and host.

System administrators manage the server and organization levels as code. App developers see in
Studio which value an app uses, where it comes from and whether it is locked, read-only. They can
give the app its own value, or remove it so that the app inherits again. Studio never shows the
secrets of an inherited value.

## Setting groups

| Group    | Server value                        | Organization value         | App value                                           |
| -------- | ----------------------------------- | -------------------------- | --------------------------------------------------- |
| `email`  | The SMTP server of the installation | An SMTP server             | [Email settings](../guides/smtp.md) of an app       |
| `login`  | An OpenID Connect provider          | An OpenID Connect provider | The [OAuth2 secrets](../guides/oauth2.md) of an app |
| `sentry` | A Sentry DSN                        | A Sentry DSN               | [Settings](../app/index.md#settings) of an app      |

The `email` group of an organization has these fields.

| Field      | Required | Description                                                                 |
| ---------- | -------- | --------------------------------------------------------------------------- |
| `host`     | Yes      | The host of the SMTP server.                                                |
| `port`     | Yes      | The port of the SMTP server.                                                |
| `secure`   | Yes      | Whether the connection uses implicit TLS.                                   |
| `user`     | No       | The user to authenticate with. Requires `password`.                         |
| `password` | No       | The password to authenticate with. Requires `user`.                         |
| `from`     | No       | The sender address. Defaults to `user`, so a relay without `user` needs it. |
| `name`     | No       | The sender name of emails which neither the app nor the email action names. |

An organization SMTP server may use a private address.

The `login` group has these fields at both levels.

| Field          | Required | Description                                                                                         |
| -------------- | -------- | --------------------------------------------------------------------------------------------------- |
| `issuer`       | Yes      | The OpenID Connect issuer. The server discovers the endpoints of the provider from it.              |
| `clientId`     | Yes      | The client ID of the apps at the provider.                                                          |
| `clientSecret` | Yes      | The client secret of the apps at the provider.                                                      |
| `name`         | Yes      | The label of the login button.                                                                      |
| `icon`         | No       | The Font Awesome icon of the login button. Defaults to `user`.                                      |
| `scope`        | No       | The scope to request, which must contain `openid`. Defaults to `openid email profile`.              |
| `groupClaim`   | No       | The claim which holds the groups of the user. Defaults to `groups`.                                 |
| `trustEmail`   | No       | Whether a user logs in as the app member with the same verified email address. Defaults to `false`. |

Register `https://<studio-host>/callback` as a redirect URI of the client at the provider, where
`<studio-host>` is the host of Appsemble Studio. The server logs users in with the authorization
code flow and PKCE, keeps the state and nonce of a login in an encrypted cookie on the Studio host,
and validates the issuer, audience and nonce of the ID token. It reads the user info endpoint when
the provider has one. The provider must return the email address of the user.

Without `trustEmail`, a user whose email address belongs to an app member is asked to link the
accounts by logging in once with another login method of that member. `trustEmail: true` skips this
when both the provider and the app member verified the email address: the user logs in as that
member. It keeps members whom the provider gives another subject, such as after an issuer change, or
when Microsoft Entra ID gives the inherited client another subject than the app's own OAuth2 secret.
Only set it for a provider which verifies the email addresses of its users.

A locked `login` makes every app of its level log users in through the provider. It leaves the other
login methods of the apps on, such as SAML, Appsemble login and password login.
[Inherited login provider](../guides/oauth2.md#inherited-login-provider) describes how apps use the
provider, which users it admits and what a changed `issuer` means for app members.

The `sentry` group is the Sentry project to which apps report client-side errors.

| Field         | Required | Description                                                      |
| ------------- | -------- | ---------------------------------------------------------------- |
| `dsn`         | Yes      | The Sentry DSN, such as `https://<key>@sentry.example.com/<id>`. |
| `environment` | No       | The Sentry environment of the events.                            |

It is separate from the Sentry DSN of the installation itself, to which the server and Studio report
errors. Apps never report to that DSN: an app without a DSN at any level reports nowhere. The server
value is a project of the installation, so an app reports to it only on the domains in
`sentry.allowedDomains` of the Helm chart (`SENTRY_ALLOWED_DOMAINS`). An organization chooses its
DSN for its apps, so they report to it on any domain, custom domains included, and so does a DSN of
the app itself. A DSN is not a secret, because every browser which opens an app receives it, so
Studio shows the inherited DSN in full.

## Configuration

The server command `configure-app-settings` stores the server and organization levels in the
database, from the YAML file in `--config`. The file holds the setting groups of the server in
`server`, and those of each organization in `organizations`, keyed by organization ID. Each group
has a `value` and an optional `locked`. A secret in a value is a file: `passwordFile` holds the path
of a file with the `password`, and `clientSecretFile` the path of a file with the `clientSecret`.

```yaml
server:
  email:
    locked: true
  login:
    value:
      issuer: https://login.example.com/realms/apps
      clientId: appsemble-apps
      clientSecretFile: /run/secrets/login-client-secret
      name: Example account
organizations:
  example:
    email:
      value:
        host: smtp.example.com
        port: 587
        secure: false
        user: apps@example.com
        passwordFile: /run/secrets/smtp-password
        from: noreply@example.com
        name: Example
      locked: true
```

The command replaces all server and organization values, so a group which the file leaves out has no
value at that level, and its apps inherit from the level above. It encrypts secrets with the
`AES_SECRET` of the server, and refuses the whole file when one of its values is invalid or one of
its organizations does not exist.

The [Helm chart](helm.md) runs the command after each install, upgrade and rollback, with the file
it writes from its values `appSettings` and `organizationAppSettings`, and a Kubernetes Secret
reference in place of each secret file: `passwordRef` in place of `passwordFile` and
`clientSecretRef` in place of `clientSecretFile`. The
[chart README](https://gitlab.com/appsemble/appsemble/-/tree/main/config/charts/appsemble#inherited-app-settings)
describes the values. With [Docker Compose](docker-compose.md), run the command in the Appsemble
image with the database settings, `AES_SECRET` and `SMTP_HOST` of the server.

## Server values

A group whose server value is part of the server configuration only takes `locked` at the server
level. The server value of `email` is the SMTP server of the installation, configured with the
`smtpSecret` of the [Helm chart](helm.md), or with the `SMTP_*` variables of
[Docker Compose](docker-compose.md). Locking it sends all app emails through it, and the command
refuses the lock without `SMTP_HOST`.

The server value of `sentry` is a Sentry DSN in the file:

```yaml
server:
  sentry:
    value:
      dsn: https://0123456789abcdef@sentry.example.com/2
      environment: production
    locked: true
```

## Organization values

Each group of an organization requires a `value`. It replaces the server value for the apps of the
organization.

## App values

App developers set an app's own value in Studio. It replaces the organization value and the server
value, unless one of them is locked.
