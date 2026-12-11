# SMTP

## Table of Contents

- [Introduction](#introduction)
- [Configuration](#configuration)
  - [Settings](#settings)
- [Inherited SMTP server](#inherited-smtp-server)
- [Notes](#notes)

## Introduction

Apps send email for a number of built-in flows, such as app member registration and email
verification, password resets, group invites, and the [`email`](../actions/miscellaneous.mdx#email)
action.

By default an app sends these emails through an inherited SMTP server: the one of its organization,
or else the one of the Appsemble installation. You can instead configure a dedicated SMTP server for
a single app, so its emails are sent from your own mail server.

## Configuration

App SMTP settings can only be configured after the app has been published. They are not part of the
app definition, cannot be set when creating an app, and cannot be configured through
`.appsemblerc.yaml` or the Appsemble CLI. Configure them in the Studio, or through the
[API](/api-explorer) using `PATCH /api/apps/{appId}`.

In the Studio, select your app, then **Secrets**, then find the **Email settings** segment. Fill in
the fields below and submit to connect the app to your SMTP server.

### Settings

| Field          | Description                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Email name     | The display name shown as sender for emails sent from this app. For example: `John Doe`.                                  |
| Email host     | The hostname of the custom SMTP server. For example: `smtp.gmail.com`.                                                    |
| Email username | The username used to authenticate against the SMTP server. This address is also used as the sender address of the emails. |
| Email password | The password used to authenticate against the SMTP server. It is encrypted when stored and is never returned by the API.  |
| Email port     | The port used for the SMTP server. Defaults to `587` when left empty. Common alternatives are `465` and `25`.             |
| Secure         | Whether TLS is used for the connection. Leave this checked if you're not sure.                                            |

## Inherited SMTP server

An app uses its own SMTP server only when the **host**, **username**, and **password** are all set.
It then sends from the **username**. Otherwise it uses the SMTP server of its organization, which
the system administrator sets for the whole organization. Without one, it uses the SMTP server of
the Appsemble installation. If none is configured, no real email is sent. See
[Inherited app settings](../deployment/app-settings.md).

The **Email settings** segment shows which SMTP server the app uses. For an inherited server it
shows where it comes from and its host, port, security, sender address and sender name, but never
its password. For the SMTP server of an organization it also shows the user. Fill in the settings to
give the app its own SMTP server. To inherit again, click **Remove the SMTP server of this app**.
This removes the app's own host, username and password.

The system administrator can fix the SMTP server for every app of an organization or installation.
The segment then says so, the SMTP server settings cannot be changed, and the app sends through the
fixed server. The app keeps its own settings, and uses them again when the system administrator
lifts the lock. The **Email name** stays editable.

The sender name of an email is the name the email action sets, else the app's **Email name**, else
the sender name of the inherited server.

## Notes

- The email password is encrypted at rest. The email settings endpoint reports only whether a
  password is set, never its value.
- The current settings can be retrieved with `GET /api/apps/{appId}/email`.
