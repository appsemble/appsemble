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
- [Database servers](#database-servers)

## Levels

A setting is resolved at three levels. The most specific level that has a value wins.

| Level        | Set by               | Where                                       |
| ------------ | -------------------- | ------------------------------------------- |
| Server       | System administrator | The configuration of the whole installation |
| Organization | System administrator | The Helm chart, per organization            |
| App          | App developer        | Studio, per app                             |

The database server is the exception: the system administrator also sets its app level, in the Helm
chart. See [Database servers](#database-servers).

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

| Group    | Server default                            | Organization value                 | App value                                                    |
| -------- | ----------------------------------------- | ---------------------------------- | ------------------------------------------------------------ |
| Database | The PostgreSQL server of the installation | `organizationAppSettings.database` | `organizationAppSettings.<organization>/<app path>.database` |
| Email    | The SMTP server of the installation       | `organizationAppSettings.email`    | [Email settings](../guides/smtp.md) of an app                |

## Server defaults

The SMTP server of the installation is the server default for app emails. Configure it with the
`smtpSecret` of the [Helm chart](helm.md), or with the `SMTP_*` variables of
[Docker Compose](docker-compose.md). Lock it with the chart value `appSettings.email.locked`, or the
variable `APP_EMAIL_LOCKED=true`.

The [PostgreSQL server](postgresql.md) of the installation is the server default for app databases.
Lock it with the chart value `appSettings.database.locked`, or the variable
`APP_DATABASE_LOCKED=true`.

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
```

`locked` is optional. The chart applies the values after each install and upgrade. An organization
or group which is missing from the map has no value, so its apps inherit the server default. The
[chart README](https://gitlab.com/appsemble/appsemble/-/tree/main/config/charts/appsemble#organization-app-settings)
describes each field.

Without Helm, apply the same mapping with the server command `configure-organization-app-settings`.
It takes the mapping as a YAML file in `--config`, with a file path in place of each secret
reference: `passwordFile` in place of `passwordRef`.

## App values

App developers set an app's own value in Studio. It replaces the organization value and the server
default.

## Database servers

Each app has a database of its own. The server creates it when it creates the app, on the database
server of the most specific level: a value for the app, else the value of its organization, else the
PostgreSQL server of the installation. A key `<organization>/<app path>` in
`organizationAppSettings` holds the value for a single app, which takes only `database`. It applies
to the app which gets that path in that organization when it is created, so an app that already
exists keeps its database where it is.

```yaml
organizationAppSettings:
  example:
    database:
      host: postgresql.example.com
      port: 5432
      user: example-apps
      passwordRef:
        name: example-postgresql
        key: password
      ssl: true
  example/payroll:
    database:
      host: payroll-postgresql.example.com
      port: 5432
      user: payroll
      passwordRef:
        name: payroll-postgresql
        key: password
      ssl: true
```

The `user` needs the `CREATEDB` attribute and nothing more, since the server creates no roles. The
server connects to the `postgres` database as this user to create the app database, which the user
then owns, and to drop it when the app is deleted for good. The app connects to its database as the
same user. `ssl` makes these connections use TLS.

Each app records the connection of its database, password included, when it is created. Changing or
removing a value therefore moves no database, and a new password of the user does not reach the apps
which already use it. Moving a database to another server is a task for the system administrator.

A locked organization value or server default fixes the database server for new apps: the server
ignores the values of single apps, and the API refuses the `db*` values of an app, such as the
`--db-host` option of `appsemble app publish`. Studio shows app developers where the database of an
app lives and which level put it there, never the user or its password.

The commands which work on app databases connect to each database with the connection the app
records: `migrate`, `backup-production-data` and the cleanup jobs cover the databases on every
server. `restore-data-from-backup` restores all app databases onto the PostgreSQL server of the
installation it runs on.
