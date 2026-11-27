# Inherited app settings

Some settings are the same for nearly every app of an installation, such as the SMTP server that
sends app emails. Apps inherit these settings, so a system administrator configures them once for
all apps.

## Table of contents

- [Levels](#levels)
- [Setting groups](#setting-groups)
- [Server defaults](#server-defaults)
- [Organization values](#organization-values)
- [App values](#app-values)

## Levels

A setting is resolved at three levels. The most specific level that has a value wins.

| Level        | Set by               | Where                                       |
| ------------ | -------------------- | ------------------------------------------- |
| Server       | System administrator | The configuration of the whole installation |
| Organization | System administrator | The Helm chart, per organization            |
| App          | App developer        | Studio, per app                             |

A level always replaces a whole setting group, never single fields. For example, an SMTP password
always comes from the same level as its user and host.

A system administrator can lock a group at the server or organization level. Lower levels then
cannot replace it: an app cannot get a value of its own, and the server ignores app values stored
before the lock. A locked server default also replaces organization values.

System administrators manage the server and organization levels as code. App developers see in
Studio which value an app uses and where it comes from, read-only. They can give the app its own
value, or remove it so that the app inherits again. Studio never shows the secrets of an inherited
value.

## Setting groups

| Group | Server default                      | Organization value              | App value                                       |
| ----- | ----------------------------------- | ------------------------------- | ----------------------------------------------- |
| Email | The SMTP server of the installation | `organizationAppSettings.email` | [Email settings](../guides/smtp.md) of an app   |
| Login | `appSettings.login`                 | `organizationAppSettings.login` | [OAuth2 secrets](../guides/oauth2.md) of an app |

## Server defaults

The SMTP server of the installation is the server default for app emails. Configure it with the
`smtpSecret` of the [Helm chart](helm.md), or with the `SMTP_*` variables of
[Docker Compose](docker-compose.md). Lock it with the chart value `appSettings.email.locked`, or the
variable `APP_EMAIL_LOCKED=true`.

The server default login provider is an OpenID Connect issuer in `appSettings.login` of the Helm
chart, or the `APP_LOGIN_*` variables, such as `APP_LOGIN_ISSUER`, of the server.

```yaml
appSettings:
  login:
    issuer: https://login.example.com/realms/apps
    clientId: appsemble-apps
    clientSecretRef:
      name: app-login
      key: client-secret
    name: Example account
    icon: building
    scope: openid email profile
    groupClaim: groups
    locked: true
```

Apps find the endpoints of the provider through OpenID Connect discovery. Register
`https://<studio-host>/callback` as the redirect URI of the client. The provider's subjects identify
app members per issuer: when the issuer of an app's login provider changes, its users link their app
account again. Apps keep their own role mappings, which match the groups in `groupClaim`.

## Organization values

Set organization values in the `organizationAppSettings` value of the Helm chart, keyed by
organization ID. Secrets come from Kubernetes Secret references.

```yaml
organizationAppSettings:
  example:
    email:
      host: smtp.example.com
      port: 587
      secure: false
      user: apps@example.com
      passwordRef:
        name: example-smtp
        key: password
      name: Example
      locked: true
    login:
      issuer: https://login.example.com/realms/example
      clientId: example-apps
      clientSecretRef:
        name: example-login
        key: client-secret
      name: Example account
```

`locked` is optional. The chart applies the values after each install and upgrade. An organization
or group which is missing from the map has no value, so its apps inherit the server default. The
[chart README](https://gitlab.com/appsemble/appsemble/-/tree/main/config/charts/appsemble#organization-app-settings)
describes each field.

Without Helm, apply the same mapping with the server command `configure-organization-app-settings`.
It takes the mapping as a YAML file in `--config`, with a file path in place of each secret
reference: `passwordFile` in place of `passwordRef` and `clientSecretFile` in place of
`clientSecretRef`.

## App values

App developers set an app's own value in Studio. It replaces the organization value and the server
default.
