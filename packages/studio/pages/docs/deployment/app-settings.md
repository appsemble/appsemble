# Inherited app settings

Some settings are the same for nearly every app of an installation, such as the SMTP server that
sends app emails or the login provider of app members. Apps inherit these settings, so a system
administrator configures them once for all apps.

## Table of contents

- [Levels](#levels)
- [Setting groups](#setting-groups)
- [App settings files](#app-settings-files)
- [Server values](#server-values)
- [Organization values](#organization-values)
- [App values](#app-values)

## Levels

A setting is resolved at three levels.

| Level        | Set by               | Where                                                  |
| ------------ | -------------------- | ------------------------------------------------------ |
| Server       | System administrator | The app settings file of the server, or the Helm chart |
| Organization | System administrator | The organization app settings file, or the Helm chart  |
| App          | App developer        | Studio, per app                                        |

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

| Group   | Server value                        | Organization value         | App value                                           |
| ------- | ----------------------------------- | -------------------------- | --------------------------------------------------- |
| `email` | The SMTP server of the installation | An SMTP server             | [Email settings](../guides/smtp.md) of an app       |
| `login` | An OpenID Connect provider          | An OpenID Connect provider | The [OAuth2 secrets](../guides/oauth2.md) of an app |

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

| Field          | Required | Description                                                                            |
| -------------- | -------- | -------------------------------------------------------------------------------------- |
| `issuer`       | Yes      | The OpenID Connect issuer. The server discovers the endpoints of the provider from it. |
| `clientId`     | Yes      | The client ID of the apps at the provider.                                             |
| `clientSecret` | Yes      | The client secret of the apps at the provider.                                         |
| `name`         | Yes      | The label of the login button.                                                         |
| `icon`         | No       | The Font Awesome icon of the login button. Defaults to `user`.                         |
| `scope`        | No       | The scope to request, which must contain `openid`. Defaults to `openid email profile`. |
| `groupClaim`   | No       | The claim which holds the groups of the user. Defaults to `groups`.                    |

Register `https://<studio-host>/callback` as a redirect URI of the client at the provider, where
`<studio-host>` is the host of Appsemble Studio. The server logs users in with the authorization
code flow and PKCE, keeps the state and nonce of a login in an encrypted cookie on the Studio host,
and validates the issuer, audience and nonce of the ID token. It reads the user info endpoint when
the provider has one. The provider must return the email address of the user.

A locked `login` makes every app of its level log users in through the provider. It leaves the other
login methods of the apps on, such as SAML, Appsemble login and password login.
[Inherited login provider](../guides/oauth2.md#inherited-login-provider) describes how apps use the
provider, which users it admits and what a changed `issuer` means for app members.

## App settings files

The server and organization levels are YAML files of setting groups. Each group has a `value` and an
optional `locked`. A secret in a value is a file: `passwordFile` holds the path of a file with the
`password`, and `clientSecretFile` the path of a file with the `clientSecret`.

```yaml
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

The [Helm chart](helm.md) writes these files from its values `appSettings` and
`organizationAppSettings`, with a Kubernetes Secret reference in place of each secret file:
`passwordRef` in place of `passwordFile` and `clientSecretRef` in place of `clientSecretFile`. The
[chart README](https://gitlab.com/appsemble/appsemble/-/tree/main/config/charts/appsemble#organization-app-settings)
describes the values.

## Server values

The server reads its app settings file at startup from `--app-settings`, or the variable
`APP_SETTINGS`, and refuses to start when the file is invalid. A group whose server value is part of
the server configuration only takes `locked` from the file. The server value of `email` is the SMTP
server of the installation, configured with the `smtpSecret` of the [Helm chart](helm.md), or with
the `SMTP_*` variables of [Docker Compose](docker-compose.md). To send all app emails through it:

```yaml
email:
  locked: true
```

Locking `email` without an SMTP server stops the server from starting.

The server value of `login` comes from the file:

```yaml
login:
  value:
    issuer: https://login.example.com/realms/apps
    clientId: appsemble-apps
    clientSecretFile: /run/secrets/login-client-secret
    name: Example account
  locked: true
```

## Organization values

The organization app settings file maps organization IDs to their setting groups, where each group
requires a `value`. Apply it with the server command `configure-organization-app-settings`, which
takes the file in `--config`. The Helm chart runs it after each install and upgrade. The command
replaces all organization values, so an organization or group which is missing from the file has no
value, and its apps inherit the server value.

## App values

App developers set an app's own value in Studio. It replaces the organization value and the server
value, unless one of them is locked.
