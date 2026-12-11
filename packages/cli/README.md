# ![](https://gitlab.com/appsemble/appsemble/-/raw/0.42.7/config/assets/logo.svg) Appsemble CLI

> Manage apps and blocks from the command line.

[![npm](https://img.shields.io/npm/v/@appsemble/cli)](https://www.npmjs.com/package/@appsemble/cli)
[![GitLab CI](https://gitlab.com/appsemble/appsemble/badges/0.42.7/pipeline.svg)](https://gitlab.com/appsemble/appsemble/-/releases/0.42.7)
[![Prettier](https://img.shields.io/badge/code_style-prettier-ff69b4.svg)](https://prettier.io)

## Table of Contents

- [Installation](#installation)
- [Usage](#usage)
  - [Authentication](#authentication)
  - [Organizations](#organizations)
  - [Apps](#apps)
  - [Blocks](#blocks)
  - [Groups](#groups)
  - [Assets](#assets)
  - [Resources](#resources)
  - [Backup restore](#backup-restore)
  - [Cronjobs](#cronjobs)
- [License](#license)

## Installation

```sh
npm install @appsemble/cli
```

## Usage

A full list of functionalities can be achieved by running the following command:

```sh
appsemble --help
```

Every subcommand also supports the `--help` flag.

### Authentication

The Appsemble CLI uses OAuth2 client credentials to authenticate to the Appsemble server.

To login, run the following command and follow the instructions in the output:

```sh
appsemble login
```

If you sign in to Appsemble through your organization's single sign-on, the organization's identity
provider authorizes the new client credentials for offline access. They keep working after you sign
out of Appsemble Studio, until the provider ends that authorization; then run `appsemble login`
again.

To logout, run the following command and select the client credentials to remove:

```sh
apsemble logout
```

The Appsemble CLI also supports authentication using the `--client-credentials` option or the
`APPSEMBLE_CLIENT_CREDENTIALS` environment variable. This is mostly useful for automation. For CI
pipelines, use the client credentials of an organization
[service account](https://appsemble.app/docs/studio/service-accounts).

### Organizations

The Appsemble CLI can be used to create and update organizations. For example:

```sh
appsemble organization create my-organization --name 'My Organization' --icon icon.png
```

### Apps

The Appsemble CLI allows you to bootstrap an Appsemble app into a standard Appsemble project layout.
The command is followed by a series of interactive questions. You can also pass the values as
arguments.

```sh
appsemble app create
```

The Appsemble CLI can be used to create, export, import and update apps. For example, to create an
app in the `apps/my-app` directory, run:

```sh
appsemble app publish apps/my-app
```

Similarly, to update an app using an app directory, run the following command:

```sh
appsemble app update --id <app-id> <path/to/updated app>.
```

If you want to update settings for an app, run the following command:

```sh
appsemble app patch --id <app-id>
```

Use `--help` flag with the above command to view the supported arguments.

---

**🛈NOTE**

> The `app patch` command supports updating the `locked` property of an app, locked property is
> updated before other properties. If you set the locked property to `fullLock`, any other changes
> won’t be applied unless you are using `--force` flag.

---

To delete an app using the CLI use the following command:

```sh
appsemble app delete --id <appId>
```

To export an app as a zip file, run the following:

```sh
appsemble app export --id <app-id>
```

Supported arguments for this command are `resources`, `assets` and `path`. Resources is used to
specify whether to include the resources in the exported file, the same can be applied to assets and
path is the path of the folder where you want to put your downloaded file. The default path is
`./apps`, and resources and assets are by default `false`.

To import an app from a zip file, use the following command:

```sh
appsemble app import <path-of-zip-file> --organization <organizationId>
```

For a more in depth explanation of how to build apps, use our
[app building guide](https://appsemble.app/docs/guides).

### Blocks

The Appsemble CLI allows you to bootstrap an Appsemble block into a standard Appsemble project
layout. The command is followed by a series of interactive questions.

```sh
appsemble block create
```

The Appsemble CLI can also be used to publish and delete (although we don’t recommend doing it in
production) Appsemble blocks. For example, to publish all blocks in the `blocks` directory, run:

```sh
appsemble block publish blocks/*
```

or to publish a single block located in some other directory, run

```sh
appsemble block publish path/to/block/directory
```

Blocks can be deleted if they are not in use by any apps. To delete a block, run

```sh
appsemble block delete <block-name:block-version>
```

Organization id can be passed as an argument(default for which is “appsemble”).

To know more about the block related commands, run

```sh
appsemble block --help
```

Building blocks uses
[![](https://avatars.githubusercontent.com/u/2105791?s=16) Webpack](https://webpack.js.org). To use
this, install the additional dependencies
[`webpack`](https://www.npmjs.com/package/webpack/v/4.44.1) and
[`@appsemble/webpack-config`](https://www.npmjs.com/package/@appsemble/webpack-config)

```sh
npm install webpack@webpack-4 @appsemble/webpack-config
```

For a more in-depth explanation of how to build apps, use our
[block development guide](https://appsemble.app/docs/development/developing-blocks).

### Groups

The Appsemble CLI can be used to manage groups for apps. For example, the following command creates
a new group named `My Group`:

```sh
appsemble group create 'My Group' --app-id 1 --context development
```

### Assets

The Appsemble CLI can be used to upload assets from disk. For example, the following command creates
an asset named `example-asset`:

```sh
appsemble asset publish --app-id 1 path/to/example-asset.png
```

`asset publish`, `app publish` and `app update` send a file larger than the chunk size, 8 MiB by
default, in resumable chunks, so a proxy in front of the server that refuses large request bodies
lets it through. Set the chunk size with `--chunk-size`, below the body limit of that proxy.

### Resources

The Appsemble CLI can be used to create a resource from a JSON file or directory:

```json
[
  {
    "title": "My Resource",
    "description": "This record is an example."
  }
]
```

```sh
appsemble resource publish --app-id 1 --context development --app path/to/my-app my-resource path/to/resources/my-resource.json
```

```sh
appsemble resource publish --app-id 1 --context development --app path/to/my-app my-resource path/to/resources/*
```

And resources can also be updated when they contain an id in the JSON file.

```json
[
  {
    "id": 1,
    "title": "My Updated Resource",
    "description": "This will be the updated content of the first my-resource record."
  }
]
```

```sh
appsemble resource update --app-id 1 --context development --app path/to/my-app my-resource path/to/resources/*
```

### Backup restore

The Appsemble CLI can be used to restore app and database data from a backup file created by
`backup-production-data` (for example, `npm run appsemble -- backup-production-data`). Backup files
use the format `<backupsFilename>_<YYYYMMDDHHmmssSSS>.sql.gz` (for example,
`appsemble_prod_backup_20250101093045123.sql.gz`).

Pass `--restoreBackupFilename latest` to restore the most recent backup automatically. Resolving
`latest` lists the bucket by the backup filename prefix, so pass `--backupsBucket` and
`--backupsFilename` alongside your object storage credentials:

```sh
npm run appsemble -- restore-data-from-backup --restoreBackupFilename latest --backupsBucket <your-backups-bucket> --backupsFilename <your-backups-filename-prefix> --backupsHost <your-object-storage-host> --backupsAccessKey <your-backups-access-key> --backupsSecretKey <your-backups-secret-key>
```

To restore a specific backup instead, pass its full filename to `--restoreBackupFilename` (for
example `appsemble_prod_backup_20250101093045123.sql.gz`).

The command restores several app databases at a time and retries an app database that fails while it
restores the others. It exits with a non-zero status when the main database or any app database
could not be restored.

After restoring the backup, run the re-encryption command:

```sh
npm run appsemble -- reencrypt-secrets --old-aes-secret <old-aes-secret>
```

### Cronjobs

The Appsemble CLI can be used to run app cronjobs. The following command runs all cronjobs that were
scheduled to run in the past 5 minutes:

```sh
appsemble run-cronjobs
```

How often jobs are run (more accurately how far back the job can be scheduled for it to run) the
time interval (in minutes) can also be set with:

```sh
appsemble run-cronjobs --interval 30
```

## License

[LGPL-3.0-only](https://gitlab.com/appsemble/appsemble/-/blob/0.42.7/LICENSE.md) ©
[Appsemble](https://appsemble.com)
