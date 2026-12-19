# Appsemble Helm Chart

## Installing

### New installation

Appsemble needs an app secret for various internal settings.

```sh
kubectl create secret generic appsemble \
  --from-literal "secret=$(openssl rand -base64 30)" \
  --from-literal "aes-secret=$(openssl rand -base64 32)"
```

Appsemble needs a PostgreSQL 17 or 18 server, which the chart does not bundle. Run it with
[CloudNativePG](https://cloudnative-pg.io) as described in the
[PostgreSQL documentation](https://appsemble.app/docs/deployment/postgresql). A `Cluster` named
`appsemble-postgresql` with an application database and owner named `appsemble` matches the chart
defaults: Appsemble connects to its `appsemble-postgresql-rw` service and reads the password from
the `appsemble-postgresql-app` secret the operator creates. Any other PostgreSQL server works with
the `postgresql.host`, `postgresql.port` and `postgresql.auth` values, given a secret holding the
password of a role which owns the `appsemble` database and may create databases:

```sh
kubectl create secret generic appsemble-postgresql-app \
  --from-literal 'password=my-password'
```

The chart uses Valkey for runtime caching and rate limiting. For the bundled Valkey, create a
password secret:

```sh
kubectl create secret generic valkey \
  --from-literal "password=$(openssl rand -base64 30)"
```

Next, an SMTP secret is needed for sending emails.

```sh
kubectl create secret generic smtp \
  --from-literal 'host=my-smtp-host'
  --from-literal 'port=my-smtp-port'
  --from-literal 'secure=my-smtp-secure'
  --from-literal 'user=my-smtp-user'
  --from-literal 'pass=my-smtp-pass'
  --from-literal 'from=my-smtp-from'
```

You can leave its values empty by writing e.g. `--from-literal 'host='`, but you won’t be able to
send any mail, and Appsemble will output mails in the logs instead.

**Optional**

To copy sent mail to the sent folder of an IMAP mailbox, create an IMAP secret and set
`imapSecret=imap`.

```sh
kubectl create secret generic imap \
  --from-literal 'imap-host=my-imap-host' \
  --from-literal 'imap-port=my-imap-port' \
  --from-literal 'imap-secure=my-imap-secure' \
  --from-literal 'imap-user=my-imap-user' \
  --from-literal 'imap-pass=my-imap-pass' \
  --from-literal 'imap-copy-to-sent-folder=my-imap-copy-to-sent-folder'
```

Appsemble supports login with various OAuth2 providers. If desired, create an OAuth2 secret
containing the client ids and client secrets for each provider.

```sh
kubectl create secret generic oauth2 \
  --from-literal "github-client-id=my-github-client-id" \
  --from-literal "github-client-secret=my-github-client-secret" \
  --from-literal "gitlab-client-id=my-gitlab-client-id" \
  --from-literal "gitlab-client-secret=my-gitlab-client-secret"
```

Appsemble integrates with [Sentry] for error reporting. This requires to configure a Sentry DSN.
This is read from a secret. The server and Studio report their errors to this DSN. Apps report to
the DSN in `appSettings.sentry` or of their organization instead, see
[Inherited app settings](#inherited-app-settings).

```sh
kubectl create secret generic sentry \
  --from-literal 'dsn=my-dsn'
```

Certain endpoints in Appsemble require administrator privileges. These endpoints are protected with
a secret:

```sh
kubectl create secret generic admin-api-secret \
  --from-literal 'admin-api-secret=my-admin-api-secret'
```

Now the chart can be installed.

```sh
helm install my-appsemble oci://registry.gitlab.com/appsemble/appsemble/charts/appsemble \
  --set 'ingress.host=my-appsemble.example.com'
```

A version can be pushed again, while a digest pins the exact chart. `helm pull` prints the digest of
a version:

```sh
helm pull oci://registry.gitlab.com/appsemble/appsemble/charts/appsemble --version <version>
```

Argo CD (3.1 and later) installs the chart by digest from a native OCI source:

```yaml
source:
  repoURL: oci://registry.gitlab.com/appsemble/appsemble/charts/appsemble
  path: .
  targetRevision: sha256:<digest> # <version>
```

With `ingress.enabled`, the chart has a pre-delete hook: a Job that removes the ingresses, TLS
Secrets and DNS records the server created for organizations and app domains. Argo CD runs it as a
PreDelete hook and adds the finalizers `pre-delete-finalizer.argocd.argoproj.io` and
`pre-delete-finalizer.argocd.argoproj.io/cleanup` to the Application. When another Application
manages it (app of apps), list both in its manifest, or that Application stays OutOfSync.

The release pipeline signs each chart with [Cosign](https://docs.sigstore.dev/cosign/) keyless.
Verify a digest with Cosign 3 or later before pinning it:

```sh
cosign verify registry.gitlab.com/appsemble/appsemble/charts/appsemble@sha256:<digest> \
  --certificate-identity 'https://gitlab.com/appsemble/appsemble//.gitlab-ci.yml@refs/tags/<version>' \
  --certificate-oidc-issuer https://gitlab.com
```

### Provisioning

`provision` creates or updates an organization with a Maintainer service account, for example to
deploy apps from CI, after each install and upgrade. `user` adds a password account to the
organization, such as its first Owner; leave it out when people sign in through
[organization single sign-on](#organization-single-sign-on).

```yaml
provision:
  existingSecret: appsemble-provision
  organization:
    id: example
    subscription: enterprise
  user:
    email: owner@example.com
    name: Owner
    organizationRole: Owner
    timezone: Europe/Amsterdam
```

The Secret holds the service account's client credentials as `<id>:<secret>` and the optional user's
password. To rotate the credentials, keep the client ID, change the client secret, and run a Helm
upgrade or a full Argo CD sync. To replace the client ID, provision the new account and revoke the
old account after its clients switch over.

```sh
kubectl create secret generic appsemble-provision \
  --from-literal "client-credentials=$(openssl rand -hex 16):$(openssl rand -hex 32)" \
  --from-literal "user-password=$(openssl rand -base64 30)"
```

### Organization single sign-on

Organization Owners manage Studio single sign-on in their organization's settings, using an issuer
listed in `organizationSsoIssuers`. Operators can manage the same configuration, with any issuer,
through `organizationSso`:

```yaml
organizationSso:
  example:
    issuer: https://identity.example.com/realms/staff
    clientId: appsemble-studio
    clientSecretRef:
      name: studio-sso
      key: client-secret
    name: Staff sign-in
    scope: openid email profile
    groupClaim: groups
    policy: required-with-guests
    allowedLoginMethods: [oidc, google, gitlab]
    roleMappings:
      - group: /appsemble/owners
        role: Owner
      - group: /appsemble/maintainers
        role: Maintainer
```

The organization must exist. The provider's redirect URI is `https://<studio-host>/callback`. The
chart reads the client secret from the referenced Kubernetes Secret and applies the configuration
after migrations. Declared settings are read-only in Studio. Removing an organization from
`organizationSso` deletes its group-managed memberships and ends its sessions through the provider;
manual and guest memberships remain. Studio-managed SSO settings are unaffected.

Studio organization SSO requires Valkey for connection verification and serialized provider
renewals.

Deployment-managed SSO uses installation-operator authority. Operators verify the provider
connection and Owner mapping in a test environment and recover access through GitOps.

`optional` permits the configured ordinary login methods, `required` requires the organization's SSO
provider, and `required-with-guests` permits explicitly invited external guests to use the
configured ordinary methods. `allowedLoginMethods` takes `password`, `github`, `gitlab`, `google`
and `oidc`, the organization's own provider, and defaults to all of them. Group values match
exactly, and permissions from multiple mapped roles combine across the organization. Staff without a
matching group have no organization access.

### Inherited app settings

Apps inherit some settings unless they set their own. A setting has three levels: the server, the
organization and the app. `appSettings` holds the server level of the whole installation, and
`organizationAppSettings` holds the organization level, keyed by organization ID. Each level holds
setting groups, each with a `value` and an optional `locked`. A secret in a value is a reference to
a Kubernetes Secret, such as `passwordRef` for `password` and `clientSecretRef` for `clientSecret`.

```yaml
appSettings:
  email:
    locked: false
  sentry:
    value:
      dsn: https://0123456789abcdef@sentry.example.com/2
      environment: production

organizationAppSettings:
  example:
    email:
      value:
        host: smtp.example.com
        port: 587
        secure: false
        user: apps@example.com
        passwordRef:
          name: example-smtp
          key: password
        from: noreply@example.com
        name: Example
      locked: true
    login:
      value:
        issuer: https://login.example.com/realms/example
        clientId: appsemble
        clientSecretRef:
          name: example-login
          key: client-secret
        name: Example account
        groupClaim: roles
```

An app uses its own value, else its organization's, else the server's. A locked level wins over the
levels below it: the API then refuses an app value of its own, and the server ignores app values
stored earlier until the level is unlocked. A level always replaces a whole group, so a password and
its user come from the same level.

`email` is the SMTP connection for app emails. `from` is the sender address and defaults to `user`.
`user` and `passwordRef` are optional together, for a relay without authentication; such a relay
needs `from`. `name` is the sender name of emails which neither the app nor the email action names.
An organization connection may use a private address. The server value of `email` is the connection
in `smtpSecret`, so `appSettings.email` only takes `locked`, which requires the `host` of
`smtpSecret`.

`login` is the OpenID Connect provider through which app members log in. It requires `issuer`,
`clientId`, `clientSecretRef` and `name`, the label of the login button, and takes `icon`, `scope`,
`groupClaim` and `trustEmail`. With `trustEmail: true`, a login whose verified email address belongs
to an app member logs in as that member instead of asking to link the accounts. `appSettings.login`
sets the server value the same way, with a `value` and an optional `locked`. A locked `login` is the
only login method of its apps: the server refuses their password login, Appsemble OAuth2 login and
own SAML secrets. It requires `trustEmail: true`, so that its apps find their existing members by
their verified email address.

`database` is the PostgreSQL server on which the server creates the databases of new apps. Its
server value is the connection of `postgresql`, so `appSettings.database` only takes `locked`. A key
`<organization>/<app path>` in `organizationAppSettings` gives the app which gets that path in that
organization a database server of its own. It takes only `database`, without `locked`. App paths are
unique across the installation and follow from the app name, so a new app whose path another app
already holds gets another one, such as `payroll-2`, and its organization's database server. Apps
cannot choose a database server themselves.

```yaml
organizationAppSettings:
  example:
    database:
      value:
        host: postgresql.example.com
        port: 5432
        user: example-apps
        passwordRef:
          name: example-postgresql
          key: password
        ssl: true
  example/payroll:
    database:
      value:
        host: payroll-postgresql.example.com
        port: 5432
        user: payroll
        passwordRef:
          name: payroll-postgresql
          key: password
        ssl: true
```

The `user` needs the `CREATEDB` attribute and no other rights: the server connects to the `postgres`
database as this user to create and drop app databases, and apps connect to their database as the
same user. App databases are named after the app ID, so a database server serves one installation.
The server picks the database server when it creates an app, and the app keeps that connection,
password included, so a changed or locked value moves no existing database.

`sentry` is the Sentry project to which apps report client-side errors: its `dsn` and an optional
`environment`. A DSN is not a secret, because every browser which opens an app receives it. Apps
never report to the DSN in `sentry.secret`. Apps report to the server value only on the domains in
`sentry.allowedDomains`, and to the DSN of their organization or their own DSN on any domain.

A Job stores both values in the database with the server command `configure-app-settings` after each
install, upgrade and rollback; each organization must exist. Removing an organization or a group
from the map makes its apps inherit the server value again. Studio shows app developers which value
an app uses and where it comes from, never a secret. See
[Inherited app settings](https://appsemble.app/docs/deployment/app-settings).

### Upgrading

```sh
helm upgrade my-appsemble oci://registry.gitlab.com/appsemble/appsemble/charts/appsemble \
  --set 'ingress.host=my-appsemble.example.com'
```

Make sure `ingress.host` resolves to the ingress controller with both `A` and `AAAA` records. Point
`*.ingress.host` to the same place, preferably with a wildcard `CNAME` to the apex host.

Appsemble creates an ingress per organization which serves `<organization>.ingress.host` and
`*.<organization>.ingress.host`. Both host names need a DNS record of their own. The certificate of
that ingress covers a wildcard host, so cert-manager validates it with a DNS01 challenge, and the
challenge record makes `<organization>.ingress.host` exist in the zone, after which the wildcard
record on `ingress.host` no longer resolves anything below it. Set the `dns` values to let Appsemble
create an `A` and `AAAA` record for both host names of every organization:

```sh
helm install my-appsemble oci://registry.gitlab.com/appsemble/appsemble/charts/appsemble \
--set "dns.provider=desec" \
--set "dns.zone=example.com" \
--set "dns.secret=appsemble-dns" \
--set "dns.targets={203.0.113.10,2001:db8::10}"
# ...
```

`dns.zone` is the zone which contains `ingress.host`, `dns.targets` are the addresses of the ingress
controller, and `dns.secret` names a secret which holds the API token of the provider under the key
`dns-token`. Appsemble writes the records when an organization is created, removes them when it is
deleted, and writes the records of all organizations in the `reconcile-dns` job.

Restrict the token to the records Appsemble manages. For deSEC, give it token policies which allow
writing `A` and `AAAA` record sets in `dns.zone` and nothing else, so it cannot touch the
`_acme-challenge` records of cert-manager or the records of custom domains in the same zone.

### App host names

Apps are served on `<app>.<organization>.ingress.host` by default. Where the network cannot route
those wildcard host names, for example because a proxy in front of the cluster forwards only host
names it knows, give each app a host name of its own in the _Domain name_ app setting, as described
in the [DNS guide](https://appsemble.app/docs/guides/dns). Pick names the network already serves,
outside `ingress.host`, because Appsemble reads the host names below `ingress.host` as organizations
and apps. Create a DNS record for each name:

| App      | Domain name               | DNS record                            |
| -------- | ------------------------- | ------------------------------------- |
| `survey` | `survey.apps.example.com` | `CNAME` to `my-appsemble.example.com` |
| `intake` | `intake.apps.example.com` | `CNAME` to `my-appsemble.example.com` |

Appsemble creates an Ingress for each domain name with the `ingress.annotations` and the
cert-manager issuer of `ingress.clusterIssuer` or `ingress.issuer`. Its certificate covers a single
host, so an ACME issuer can validate it with HTTP01. For an app with its own certificate in its SSL
secrets, Appsemble writes that certificate to the TLS secret of the Ingress and sets no issuer.

## OpenShift

The OpenShift router serves an Ingress by generating a Route for each of its hosts. A host with a
TLS secret gets an `edge` Route which serves the certificate in that secret and redirects HTTP to
HTTPS. Expose Appsemble through the Ingress with certificates from cert-manager, and leave the chart
Route disabled:

```yaml
ingress:
  className: openshift-default
  host: my-appsemble.example.com
  tls: true
  tlsSecretName: appsemble-tls
  tlsWildcardSecretName: appsemble-tls-wildcard
  clusterIssuer: my-cluster-issuer
route:
  enabled: false
```

cert-manager issues a certificate for `ingress.host` into `ingress.tlsSecretName` and one for
`*.ingress.host` into `ingress.tlsWildcardSecretName`, like it does for the Ingress of every
organization. The issuer must be able to sign wildcard hosts, which takes a DNS01 solver for an ACME
issuer, and the IngressController must admit wildcard Routes
(`routeAdmission.wildcardPolicy: WildcardsAllowed`). The Ingress of an
[app host name](#app-host-names) serves a single host, so it needs neither, and the router generates
its Route once its TLS secret exists.

The Routes of `route.enabled` terminate TLS with the default certificate of the router. OpenShift
generates no Route for an Ingress host whose TLS secret does not exist. On an installation which
runs on the chart Route, set the `ingress` values first and set `route.enabled` to `false` once both
Certificates are ready.

## Migrations

The chart runs database migrations in the `migrate` Job. Server replicas do not run migrations at
startup.

On an upgrade the Job runs before the Deployment is updated, so new replicas start on the migrated
schema. If it fails, the upgrade fails and the previous replicas keep serving. The Job connects to
`postgresql.host` directly, not through PgBouncer, so it does not depend on resources the same
upgrade creates. On a new installation it runs after the other resources are created, so requests
may fail with database errors until it completes.

When the chart is deployed with ArgoCD, which cannot tell an install from an upgrade, the Job runs
as a `Sync` hook in sync wave `0` and the Deployment in wave `1`. Resources the Job needs that are
deployed alongside the chart, such as the database and its secrets, then belong in an earlier wave,
for example `argocd.argoproj.io/sync-wave: "-1"`.

Check Job status and logs after install/upgrade:

```sh
kubectl get jobs
kubectl logs job/my-appsemble-migrate
```

If you use another namespace, add `-n <namespace>`.

Optionally wait for the migration job to complete before validating the deployment:

```sh
kubectl wait --for=condition=complete job/my-appsemble-migrate --timeout=10m
```

To force migration to the latest known version during upgrade:

```sh
helm upgrade my-appsemble oci://registry.gitlab.com/appsemble/appsemble/charts/appsemble \
  --set 'ingress.host=my-appsemble.example.com' \
  --set 'migrateTo=next'
```

### Rolling back

Only the image which introduced a migration can revert it, so do not use `helm rollback`: the
previous release's image does not know the newer migrations and leaves the schema as it is. Roll
back with an upgrade of the current chart instead. It runs the current image's migrations down to
the previous version, then rolls out the previous server image:

```sh
helm upgrade my-appsemble oci://registry.gitlab.com/appsemble/appsemble/charts/appsemble \
  --version <current> \
  --set 'ingress.host=my-appsemble.example.com' \
  --set 'image.tag=<previous>' \
  --set 'migrateImage.tag=<current>' \
  --set 'migrateTo=<previous>'
```

`<current>` is the version being rolled back from and `<previous>` the version to return to. Unset
`image.tag`, `migrateImage.tag` and `migrateTo` again on the next upgrade.

### Updating Secrets

If you make changes to one or more secrets, the Appsemble kubernetes pod needs to be restarted for
these changes to be applied.

You can run the following command to restart the deployment:

```sh
kubectl rollout restart deployment appsemble
```

This will cause Kubernetes to create new pods with the updated configuration until all the pods are
new. New pods will be created one at a time, to avoid downtime.

> **Note**: This will incur some downtime.

## PgBouncer (connection pooling)

Set `pgbouncer.enabled=true` to route database traffic through PgBouncer. PgBouncer uses the
credentials of the server: `postgresql.auth.username` and the password in
`postgresql.auth.existingSecret`. Each PgBouncer pod reads them when it starts, so after changing
the password, restart both the server and PgBouncer:

```sh
kubectl rollout restart deployment my-appsemble my-appsemble-pgbouncer
```

Transaction pooling is the default when PgBouncer is enabled. `pgbouncer.maxUserConnections` limits
server connections per database user across all database pools. The default of `80` is sized for
PostgreSQL's default `max_connections=100`. Override it below the non-reserved connection budget
remaining after direct and other clients when PostgreSQL uses a different limit or is shared with
other services.

`pgbouncer.replicaCount` runs more than one pooler, spread across nodes and guarded by a
PodDisruptionBudget of `minAvailable: 1`, so a node drain or a PgBouncer rollout does not interrupt
database access. The replicas share `pgbouncer.maxUserConnections` in equal parts, since they all
authenticate as the same user, so the total number of PostgreSQL backends stays within the budget
whatever the replica count. The per-database pool sizes (`pgbouncer.mainPoolSize`,
`pgbouncer.defaultPoolSize`, `pgbouncer.maxDbConnections`) apply per replica.

Enabling PgBouncer repoints the stored hosts of server-managed app databases (`App.dbHost`) at the
pooler through a one-time migration. Disabling PgBouncer afterwards does not repoint them back:
those apps keep connecting to the removed PgBouncer service and their databases are treated as
external. Before disabling, restore the direct endpoint, for example with
`UPDATE "App" SET "dbHost" = '<postgres-host>', "dbPort" = <postgres-port> WHERE "dbHost" = '<release>-pgbouncer';`.

## PostgreSQL and PgBouncer TLS (encrypted transport)

`postgresSSL: true` (the default) makes Appsemble connect over TLS. CloudNativePG serves TLS with an
operator-managed certificate out of the box, so nothing needs to be configured on the PostgreSQL
side. When PgBouncer is enabled, Appsemble connects to PgBouncer over TLS and PgBouncer connects to
PostgreSQL over TLS:

```yaml
postgresSSL: true
pgbouncer:
  tls:
    autoGenerated: true
    client:
      sslmode: require
      protocols: secure
    server:
      sslmode: require
      protocols: secure
```

With `autoGenerated: true` each PgBouncer pod generates a self-signed certificate when it starts,
using the Appsemble image. Set `pgbouncer.tls.existingSecret` to a `kubernetes.io/tls` secret to
serve a certificate of your own instead.

The `secure` protocol shortcut allows TLS 1.2 and TLS 1.3. Set `postgresSSL: false` for a PostgreSQL
server without TLS, otherwise startup fails with a TLS-not-supported error.

## Connections to private addresses

App developers decide where the server connects on behalf of their apps: request actions, OAuth2 and
OpenID Connect logins, client credentials token requests, SAML metadata, app SMTP servers, push
notification endpoints and email attachment links. The server refuses these connections when the
host resolves to a private, loopback or link-local address. This keeps an app definition from
reaching what runs next to Appsemble, such as the Kubernetes API, PostgreSQL, Valkey, object storage
or a cloud metadata endpoint.

An installation needs an exception when its apps call services on the internal network, for example
an internal API or an OAuth2 or OpenID Connect provider such as Keycloak that runs in the cluster.
List those hosts in `ssrfAllowIpAddressList`:

```yaml
ssrfAllowIpAddressList:
  - keycloak.example.internal # The internal Keycloak service
  - 192.168.10.25 # An internal API that apps call
```

Each entry is a single IP address, a CIDR range or a host name. A host name matches the host of the
URL exactly, ignoring case, so `keycloak.example.internal` does not allow `api.example.internal`.
The server connects to a listed host name whatever private address it resolves to. Each redirect is
checked against its own host, so a listed host cannot redirect a request to a private address that
is not listed. The chart joins the entries with commas into the `SSRF_ALLOW_IP_ADDRESS_LIST`
environment variable of the server deployment and of the `run-cronjobs` cron job, which runs app
cron jobs. The variable is not set when the list is empty, which is the default.

Allow only the specific hosts an app needs. Allowing a whole private range such as `10.0.0.0/8`
opens every service in that range to every app developer on the installation.

## Private certificate authorities

The server trusts the certificate authorities bundled with Node.js. When services such as object
storage, an SMTP server or an OpenID Connect provider present certificates of a private certificate
authority, name a ConfigMap which holds its PEM certificates in `trustedCaBundle.configMap`. The
server and every Job and CronJob that runs the Appsemble image mount the key `trustedCaBundle.key`
and trust its certificates in addition to the bundled ones.

```sh
kubectl create configmap trusted-ca-bundle --from-file ca-bundle.crt=my-ca.crt
```

```yaml
trustedCaBundle:
  configMap: trusted-ca-bundle
```

On OpenShift, the cluster writes its trusted CA bundle, which includes the certificate authorities
of the cluster proxy configuration, to the key `ca-bundle.crt` of a ConfigMap with this label:

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: trusted-ca-bundle
  labels:
    config.openshift.io/inject-trusted-cabundle: 'true'
```

Node.js reads one extra file of certificates, so the bundle takes the place of the
[Mailpit](#mailpit) certificate. Add that certificate to the bundle when apps send email through the
bundled Mailpit.

## Health checks

The server serves three operational endpoints on every hostname, following the
[MicroProfile Health](https://microprofile.io/specifications/health/) response format:

| Endpoint        | Answers                                                    | Read by                                          |
| --------------- | ---------------------------------------------------------- | ------------------------------------------------ |
| `/health/live`  | A constant `UP`, without touching any dependency           | The startup and liveness probes                  |
| `/health/ready` | Whether PostgreSQL answers and whether the pod is draining | The readiness probe; point uptime monitors here  |
| `/version`      | The Appsemble version, commit SHA and build time           | A person verifying which build a hostname serves |

Valkey is a soft dependency: the server keeps serving apps without it, so it is not part of
readiness. `/health/ready` also reports S3 as the check `s3`, which lists the bucket of the block
assets, without letting it decide readiness: an S3 outage leaves the API up, and a rejected key
shows as `DOWN` with the error code, such as `InvalidAccessKeyId`. `/api/health` is a deprecated
alias of `/health/ready`.

## Valkey

The chart deploys one Valkey pod by default. Valkey holds the app-serving cache (with a default
`appServingCacheTtl` of 300 seconds), the sliding-window counters for e-mail registration and app
password rate limits, and the locks that keep replicas from writing to one upload at once. It holds
no sessions or queues. If Valkey restarts, the cache and counters reset; the server keeps serving
requests and reconnects when Valkey returns. Cache operations fail fast during the outage,
registration requests and password attempts proceed without rate limits, and files sent in chunks
fail until Valkey is back.

The bundled Valkey has no persistent volume because its data is disposable. It has no replicas: the
dependency chart does not promote a replica when the primary fails, so replicas would not keep the
server's single-writer endpoint available. The bundled setup uses the `valkey` secret created above.
`valkey.auth.usersExistingSecret` names that secret, and `valkey.auth.aclUsers.default.passwordKey`
selects its `password` key.

On OpenShift, install the chart with its `values-openshift.yaml` file. The `restricted-v2` security
context constraint assigns the user and group IDs of the namespace to each pod and rejects a pod
which sets its own, so the file unsets the fixed IDs of the bundled Valkey. With ArgoCD, list the
file in `helm.valueFiles` of the chart source. With Helm, pass it with `--values` from the unpacked
chart (`helm pull --untar`).

To use a platform-managed Valkey or Redis service, create a password secret and set
`valkey.enabled=false` with `externalValkey` connection settings:

```sh
kubectl create secret generic external-valkey \
  --from-literal 'password=my-password'
```

```yaml
valkey:
  enabled: false
externalValkey:
  host: valkey.example.com
  port: 6379
  username: default
  tls: true
  existingSecret: external-valkey
  passwordKey: password
```

The chart reads `externalValkey.passwordKey` from `externalValkey.existingSecret` in the release
namespace. Set `host`, `port`, `username` and `tls` to match the external service. The chart does
not deploy a bundled Valkey pod when `valkey.enabled=false`.

## Mailpit

The chart bundles [Mailpit](https://mailpit.axllent.org), an SMTP server that captures mail instead
of delivering it. Its web interface is served at `mailpit.<ingress.host>`. Set `mailpit.enabled` to
`false` to leave it out.

The bundled Mailpit reads its SMTP and web interface logins from two htpasswd secrets and serves
SMTP with a TLS certificate for its service name, `<release name>-mailpit-smtp`:

```sh
htpasswd -nbB my-smtp-user my-smtp-pass > smtp.htpasswd
htpasswd -nbB my-ui-user my-ui-pass > ui.htpasswd
kubectl create secret generic mailpit-smtp --from-file smtp.htpasswd
kubectl create secret generic mailpit-ui --from-file ui.htpasswd

openssl req -x509 -nodes -days 365 -newkey rsa:2048 -keyout mailpit.key -out mailpit.crt \
  -subj '/CN=appsemble-mailpit-smtp' -addext 'subjectAltName=DNS:appsemble-mailpit-smtp'
kubectl create secret tls mailpit-tls --cert mailpit.crt --key mailpit.key
```

Name the TLS secret in `mailpit.mailpit.smtp.tls.secretName`. The chart does not render without it
while Mailpit is enabled. The Appsemble server trusts the certificate in that secret, unless it
trusts a [private certificate authority](#private-certificate-authorities) instead.

## Object storage

Appsemble stores app assets and block assets in S3 compatible object storage. The chart bundles
[SeaweedFS](https://artifacthub.io/packages/helm/seaweedfs/seaweedfs) (`seaweedfs.*` values) and
reads the connection from the `s3` secret (`seaweedfs.s3.credentials.admin.existingSecret`), which
the bundled SeaweedFS also uses for its admin credentials:

```sh
kubectl create secret generic s3 \
  --from-literal 'host=my-s3-host' \
  --from-literal 'port=443' \
  --from-literal 'secure=true' \
  --from-literal 'access-key=my-access-key' \
  --from-literal 'secret-key=my-secret-key'
```

With `seaweedfs.enabled=true` (the default) Appsemble connects to the bundled S3 gateway inside the
cluster and ignores `host`, `port` and `secure` of the secret. To bring your own object storage, set
`seaweedfs.enabled=false`; the secret then provides the endpoint. `s3.region` is sent with every
request and `s3.pathStyle=true` addresses buckets in the URL path, which SeaweedFS, MinIO and ODF
need and Hetzner and AWS accept.

The bundled SeaweedFS runs one pod that serves the master, volume, filer and S3 roles together
(`seaweedfs.allInOne`), backed by one PersistentVolumeClaim (`seaweedfs.allInOne.data`). It suits
development and small installations; point the chart at the platform's own object storage for
production.

### Layouts

`s3.bucket` selects how objects are laid out:

|                          | `s3.bucket` empty (default)                                                                     | `s3.bucket` set                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| App asset                | bucket `app-<appId>`, key `<assetId>`                                                           | bucket `s3.bucket`, key `apps/<appId>/<assetId>`                                     |
| Block asset              | bucket `appsemble-block-assets`, key `<org>/<block>/<version>/<blockVersionId>/<filename>`      | bucket `s3.bucket`, key `blocks/<org>/<block>/<version>/<blockVersionId>/<filename>` |
| Upload in progress       | bucket `appsemble-uploads`, key `uploads/<uploadId>`                                            | bucket `s3.bucket`, key `uploads/<uploadId>`                                         |
| Bucket creation          | at runtime by the server                                                                        | never; the bucket is pre-provisioned                                                 |
| Block assets public read | the server sets a bucket policy on `appsemble-block-assets` when `blockAssets.publicUrl` is set | granted on `blocks/*` when provisioning the bucket; the server sets no policy        |
| Credentials need         | create buckets, put bucket policies, object CRUD, multipart uploads                             | get, put, delete and list objects and multipart uploads in the one bucket            |

The single bucket suits providers that limit the number of buckets, credentials that cannot create
buckets, and buckets claimed through Kubernetes. `blockAssets.publicUrl` serves block assets from
`<publicUrl>/<bucket>/<key>` in both layouts.

In either layout, an app published with `appsemble app publish --s3-bucket <name>` keeps its assets
in that pre-provisioned bucket, key `<assetId>`. The name must start with `s3.appBucketPrefix`, and
no two apps can share a bucket; when the prefix is empty, apps cannot name their own bucket. The
server never creates such a bucket, and the chart's asset backups leave it out: its owner provisions
and backs it up. Changing the bucket later does not move existing assets.

### Permissions

The credentials in the `s3` secret need `s3:ListBucket` on the bucket (`arn:aws:s3:::<bucket>`) and
the other actions on its keys. With `s3.bucket` set the server uses the prefixes `apps/`, `blocks/`
and `uploads/`; a policy scoped to prefixes must include all three.

| Action                        | Used for                                                                                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `s3:GetObject`                | Serving app assets and block assets; reading the state of a resumable upload, and its file when a request uses it                                                     |
| `s3:PutObject`                | Storing app assets and block assets; creating a resumable upload and storing its chunks (CreateMultipartUpload, UploadPart and CompleteMultipartUpload fall under it) |
| `s3:DeleteObject`             | Deleting app assets and block assets, and finished, cancelled or expired uploads                                                                                      |
| `s3:AbortMultipartUpload`     | Cancelling a resumable upload; aborting the multipart upload of a file whose size is not known in advance when it fails                                               |
| `s3:ListMultipartUploadParts` | Finding how far a resumable upload got when a chunk arrives or a client resumes                                                                                       |
| `s3:ListBucket`               | Finding expired uploads under `uploads/` in the daily cleanup; in the default layout, checking whether a bucket exists; reporting S3 in `/health/ready`               |

Without `s3:DeleteObject`, the daily cleanups fail for every app that has files to delete, and keep
its deleted and expired records.

The Studio, apps and CLI send every file larger than `uploadChunkSize` as a resumable upload under
`uploads/`, so without these actions there no such file can be uploaded. In the default layout the
server also needs `s3:CreateBucket`, and `s3:PutBucketPolicy` when `blockAssets.publicUrl` is set.

An app's own bucket (`appsemble app publish --s3-bucket`) holds no uploads, so it needs neither
`s3:ListMultipartUploadParts` nor `s3:ListBucket`.

### Provisioning the bucket

Create the bucket before installing the chart and, when `blockAssets.publicUrl` is set, allow
anonymous reads on the `blocks/` prefix:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": "*",
      "Action": ["s3:GetObject"],
      "Resource": ["arn:aws:s3:::my-bucket/blocks/*"]
    }
  ]
}
```

- **OpenShift Data Foundation**: create an `ObjectBucketClaim` in the release namespace. ODF
  generates the bucket, a `ConfigMap` with `BUCKET_HOST`, `BUCKET_PORT` and `BUCKET_NAME`, and a
  `Secret` with `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`; create the `s3` secret from them
  and set `s3.bucket` to `BUCKET_NAME`. Apply the policy above with
  `aws s3api put-bucket-policy --bucket <name> --policy file://policy.json`.
- **Hetzner Object Storage**: create the bucket in the Cloud Console and S3 credentials for the
  project. Use `host=<location>.your-objectstorage.com`, `port=443`, `secure=true` and
  `s3.region=<location>` (for example `fsn1`). Apply the policy above with
  `aws s3api put-bucket-policy` against that endpoint.
- **SeaweedFS**: the bundled chart creates buckets on install. Anonymous read cannot be scoped to a
  prefix through an identity, so apply the policy above with `aws s3api put-bucket-policy` when
  `blockAssets.publicUrl` is set:

  ```yaml
  s3:
    bucket: appsemble
  seaweedfs:
    allInOne:
      s3:
        createBuckets:
          - name: appsemble
  ```

### Switching an existing installation to a single bucket

Objects are not migrated automatically. Copy them once with [rclone](https://rclone.org) while the
installation is stopped, then upgrade with `s3.bucket` set:

```sh
rclone lsf src: --dirs-only | sed 's:/$::' | grep -E '^app-[0-9]+$' | while read -r bucket; do
  rclone copy "src:${bucket}" "dst:my-bucket/apps/${bucket#app-}"
done
rclone copy src:appsemble-block-assets dst:my-bucket/blocks
```

`src` and `dst` are rclone remotes for the current and the new object storage; they can point at the
same server.

### Moving from the bundled MinIO to SeaweedFS

SeaweedFS starts with an empty volume and the upgrade removes the MinIO Deployment, so objects have
to be copied across by hand. The MinIO PersistentVolumeClaim survives when it carries
`helm.sh/resource-policy: keep`, but nothing serves it once the Deployment is gone: copy the objects
out **before** upgrading.

1. Scale the Appsemble Deployment to zero so nothing writes while the copy runs.
2. With the old MinIO still running, copy every bucket to a holding location:

   ```sh
   rclone sync minio: holding:
   ```

3. Upgrade the chart with `--set replicaCount=0`. The upgrade re-applies `replicaCount`, so without
   it the server is serving again before its objects are, and `rclone sync` deletes whatever it
   writes in the meantime. SeaweedFS comes up with an empty volume.
4. Copy the objects into SeaweedFS:

   ```sh
   rclone sync holding: seaweedfs:
   ```

5. Compare `rclone size seaweedfs:` with the same command on the holding remote, then scale the
   Appsemble Deployment back up.

`minio`, `holding` and `seaweedfs` are rclone remotes; `holding` can be a local directory. With
`assetsBackups.enabled=true` the backup bucket already holds a copy of the app assets, so step 2 can
be replaced by a final run of the backup CronJob and step 4 by `sh scripts/s3-assets-restore.sh`.
Block assets are not part of those backups and always need the rclone copy.

## Zero-downtime rollouts

The Deployment rolls with `maxSurge: 1` and `maxUnavailable: 0`, so a replacement pod passes its
readiness probe before an old one is stopped. A single-replica install therefore also rolls over
without a gap.

Stopping a pod is staged, because removal from the Service endpoints is asynchronous and would
otherwise drop requests still being routed to it:

1. The pod keeps answering normally for `preStopSleepSeconds`, while the removal propagates.
2. It is sent `SIGTERM`. `/health/ready` reports `DOWN` from that moment, the server stops accepting
   connections, finishes the requests in flight and closes its database connections.
3. `terminationGracePeriodSeconds` later, anything left is killed. Raise it above the default when
   the deployment serves requests longer than 30 seconds.

With `replicaCount` above 1, a PodDisruptionBudget of `minAvailable: 1` is rendered as well, so a
node drain or other voluntary disruption cannot evict every replica at once.

## Synchronizing blocks

When an app uses a block version that this server lacks, the server copies it from `remote` while
the app is published, and creates the block's organization by its id if needed. This covers every
block version that apps use, so a release needs no manual `appsemble block publish`. Set
`remote: null` to use only blocks published on this server.

`syncOrganizationBlocks` copies blocks before any app uses them, so Studio lists them. Each entry
names an organization and the block version to copy, because organizations release their blocks
independently and a block does not record which Appsemble version it needs:

```yaml
syncOrganizationBlocks:
  - organization: appsemble
    version: server # The Appsemble version of the image
  - organization: acme
    version: latest # The latest version of each block, or an explicit version such as 1.4.2
```

A block that the remote does not have in the requested version is skipped with a warning, and a
later upgrade copies it once the remote has it. The copy runs as a hook Job after each install and
upgrade; it needs network access to `remote`, and the install or upgrade fails when it fails.

## Variables

| Name                                        | Default                        | Description                                                                                                                               |
| ------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `replicaCount`                              | 1                              |                                                                                                                                           |
| `preStopSleepSeconds`                       | 10                             | How long a stopping pod keeps answering before it is sent `SIGTERM`, so its removal from the Service endpoints has propagated by then.    |
| `terminationGracePeriodSeconds`             | 40                             | How long a pod may take to stop before it is killed. Must cover `preStopSleepSeconds` plus the longest request.                           |
| `image.repository`                          | `appsemble/appsemble`          | Set this to `registry.gitlab.io/appsemble/appsemble` to support prerelease versions.                                                      |
| `image.tag`                                 | `nil`                          | If specified, this Docker image tag will be used. Otherwise, it will use the chart’s `appVersion`.                                        |
| `image.pullPolicy`                          | `IfNotPresent`                 | This can be used to override the default image pull policy.                                                                               |
| `nameOverride`                              | `''`                           | This can be used to override the name in the templates.                                                                                   |
| `fullnameOverride`                          | `''`                           | This can be used to override the full name in the templates.                                                                              |
| `service.type`                              | `ClusterIP`                    | The type of the Appsemble service.                                                                                                        |
| `service.port`                              | 80                             | The HTTP port on which the Appsemble service will be exposed to the cluster.                                                              |
| `ingress.enabled`                           | `true`                         | Whether or not the service should be exposed through an ingress.                                                                          |
| `ingress.className`                         | `nginx`                        | The ingress class name.                                                                                                                   |
| `ingress.annotations`                       |                                | Annotations for the Appsemble ingress.                                                                                                    |
| `ingress.host`                              | `''`                           | The host name on which the ingress will expose the service.                                                                               |
| `ingress.tls`                               | `false`                        | Whether TLS should be configured for the top-level and wildcard hosts.                                                                    |
| `ingress.tlsSecretName`                     | `''`                           | The secret name to use to configure TLS for the top level host.                                                                           |
| `ingress.tlsWildcardSecretName`             | `''`                           | The secret name to use to configure TLS for the direct wildcard host.                                                                     |
| `ingress.issuer`                            |                                | The cert-manager issuer which issues the certificates of the Appsemble and organization ingresses.                                        |
| `ingress.clusterIssuer`                     |                                | The cert-manager cluster issuer which issues the certificates of the Appsemble and organization ingresses.                                |
| `dns.provider`                              | `''`                           | The provider which serves the DNS zone of the organization host names. The only supported value is `desec`.                               |
| `dns.zone`                                  | `''`                           | The name of the DNS zone which contains the organization host names.                                                                      |
| `dns.secret`                                | `''`                           | The name of the secret which holds the API token of the DNS provider under the key `dns-token`.                                           |
| `dns.targets`                               | `[]`                           | The IP addresses the organization host names resolve to.                                                                                  |
| `route.enabled`                             | `false`                        | Whether or not the service should be exposed through an OpenShift Route.                                                                  |
| `route.host`                                | `''`                           | The host name on which the route will expose the service.                                                                                 |
| `route.annotations`                         | `{}`                           | Annotations for the OpenShift Route.                                                                                                      |
| `route.tls.termination`                     | `edge`                         | TLS termination type: edge, passthrough, or reencrypt.                                                                                    |
| `route.tls.insecureEdgeTerminationPolicy`   | `Redirect`                     | Policy for handling insecure traffic: Allow, Redirect, or None.                                                                           |
| `resources.deployment.limits.memory`        | `4Gi`                          | Memory limit for the main deployment container.                                                                                           |
| `resources.deployment.limits.cpu`           | `1`                            | CPU limit for the main deployment container.                                                                                              |
| `resources.deployment.requests.memory`      | `2Gi`                          | Memory request for the main deployment container.                                                                                         |
| `resources.deployment.requests.cpu`         | `100m`                         | CPU request for the main deployment container.                                                                                            |
| `resources.jobs.limits.memory`              | `1Gi`                          | Memory limit for Job containers (migrate, provision, etc.).                                                                               |
| `resources.jobs.limits.cpu`                 | `1`                            | CPU limit for Job containers.                                                                                                             |
| `resources.jobs.requests.memory`            | `256Mi`                        | Memory request for Job containers.                                                                                                        |
| `resources.jobs.requests.cpu`               | `100m`                         | CPU request for Job containers.                                                                                                           |
| `resources.cronjobs.limits.memory`          | `256Mi`                        | Memory limit for CronJob containers.                                                                                                      |
| `resources.cronjobs.limits.cpu`             | `500m`                         | CPU limit for CronJob containers.                                                                                                         |
| `resources.cronjobs.requests.memory`        | `64Mi`                         | Memory request for CronJob containers.                                                                                                    |
| `resources.cronjobs.requests.cpu`           | `50m`                          | CPU request for CronJob containers.                                                                                                       |
| `resources.backupCronjob.limits.memory`     | `3Gi`                          | Memory limit for the backup CronJob container.                                                                                            |
| `resources.backupCronjob.limits.cpu`        | `1`                            | CPU limit for the backup CronJob container.                                                                                               |
| `resources.backupCronjob.requests.memory`   | `1Gi`                          | Memory request for the backup CronJob container.                                                                                          |
| `resources.backupCronjob.requests.cpu`      | `100m`                         | CPU request for the backup CronJob container.                                                                                             |
| `nodeSelector`                              | `{}`                           |                                                                                                                                           |
| `tolerations`                               | `[]`                           |                                                                                                                                           |
| `affinity`                                  | `{}`                           |                                                                                                                                           |
| `hostAliases`                               | `[]`                           | Extra hosts file entries for the pods that send email, such as an SMTP relay reached under its certificate name.                          |
| `smtpSecret`                                | `smtp`                         | The secret to use for configuring SMTP. The secret should contain the following values: `host`, `port`, `secure`, `user`, `pass`, `from`. |
| `imapSecret`                                | `''`                           | The secret to use for configuring IMAP, see [New installation](#new-installation). IMAP is off when empty.                                |
| `oauthSecret`                               | `nil`                          | The secret which holds client ids and client secrets for OAuth2 providers.                                                                |
| `organizationSso`                           | `{}`                           | Deployment-managed organization SSO settings and Kubernetes client-secret references.                                                     |
| `organizationSsoIssuers`                    | `[]`                           | OpenID Connect issuers which organization Owners may configure for single sign-on in Studio.                                              |
| `appSettings`                               | `{}`                           | The server values and locks of the settings which apps inherit. See [Inherited app settings](#inherited-app-settings).                    |
| `organizationAppSettings`                   | `{}`                           | Settings which the apps of an organization, or a single app, inherit. See [Inherited app settings](#inherited-app-settings).              |
| `provision`                                 | `nil`                          | The organization, service account and user to provision. See [Provisioning](#provisioning).                                               |
| `sentry.allowedDomains`                     | `[]`                           | Domains on which Studio, and apps that use the server value of `appSettings.sentry`, report to Sentry. Wildcards are supported.           |
| `sentry.secret`                             | `nil`                          | The secret from which to read the [Sentry] DSN.                                                                                           |
| `sentry.environment`                        | `nil`                          | The environment to send with Sentry error reports.                                                                                        |
| `secretSecret`                              | `appsemble`                    | The Kubernetes secret which holds the `SECRET` environment variable.                                                                      |
| `stripeApiSecretKey`                        | `''`                           | The secret which holds the Stripe API key under the key `stripe-api-secret-key`. Stripe is off when empty.                                |
| `stripeWebhookSecret`                       | `''`                           | The secret which holds the Stripe webhook signing secret under the key `stripe-webhook-secret`.                                           |
| `cronjob.jobsHistoryLimit`                  | 3                              | How long to keep logs for cronjobs in days.                                                                                               |
| `cronjob.ttlSecondsAfterFinished`           | 86400                          | Seconds after a CronJob's Job finishes before Kubernetes automatically deletes it.                                                        |
| `cronjob.enabled`                           | true                           | Deploy the app cron runner and generic maintenance CronJobs (independent of ingress/route).                                               |
| `cronjob.platform.enabled`                  | true                           | Deploy the SaaS-only CronJobs: subscription billing, production backup, container scaling.                                                |
| `migrateTo`                                 | `nil`                          | If specified, the database will be migrated to this specific version. To upgrade to the latest version, specify `next`.                   |
| `migrateImage.tag`                          | `nil`                          | The image tag of the `migrate` Job. Defaults to the server image tag. See [Rolling back](#rolling-back).                                  |
| `proxy`                                     | `false`                        | If `true`, The proxy is trusted for logging purposes.                                                                                     |
| `postgresql.host`                           | `appsemble-postgresql-rw`      | The PostgreSQL host, such as the `-rw` service of a CloudNativePG `Cluster`.                                                              |
| `postgresql.port`                           | `5432`                         | The PostgreSQL port.                                                                                                                      |
| `postgresql.auth.existingSecret`            | `appsemble-postgresql-app`     | The secret from which to read the PostgreSQL password, under the key `postgresql.auth.secretKeys.userPasswordKey` (`password`).           |
| `postgresql.auth.username`                  | `appsemble`                    | The name of the PostgreSQL user.                                                                                                          |
| `postgresql.auth.database`                  | `appsemble`                    | The name of the PostgreSQL database.                                                                                                      |
| `pgbouncer.enabled`                         | `false`                        | Whether to deploy PgBouncer between Appsemble and PostgreSQL.                                                                             |
| `pgbouncer.replicaCount`                    | `1`                            | The number of PgBouncer replicas. Above 1, a PodDisruptionBudget keeps one available.                                                     |
| `pgbouncer.image.tag`                       | `1.26.1-202611121015-trixie`   | PgBouncer image tag.                                                                                                                      |
| `pgbouncer.auth.type`                       | `scram-sha-256`                | The PgBouncer client authentication method.                                                                                               |
| `pgbouncer.tls.autoGenerated`               | `true`                         | Generate a self-signed PgBouncer service certificate when no existing TLS secret is configured.                                           |
| `pgbouncer.tls.existingSecret`              | `''`                           | The Kubernetes TLS secret PgBouncer uses for client-facing TLS. Required if auto-generation is disabled and `postgresSSL=true`.           |
| `pgbouncer.tls.client.sslmode`              | `require`                      | PgBouncer TLS mode for Appsemble-to-PgBouncer connections.                                                                                |
| `pgbouncer.tls.client.protocols`            | `secure`                       | PgBouncer TLS protocols for Appsemble-to-PgBouncer connections. `secure` allows TLS 1.2 and TLS 1.3.                                      |
| `pgbouncer.tls.server.sslmode`              | `require`                      | PgBouncer TLS mode for PgBouncer-to-PostgreSQL connections.                                                                               |
| `pgbouncer.tls.server.protocols`            | `secure`                       | PgBouncer TLS protocols for PgBouncer-to-PostgreSQL connections. `secure` allows TLS 1.2 and TLS 1.3.                                     |
| `pgbouncer.poolMode`                        | `transaction`                  | PgBouncer pooling mode.                                                                                                                   |
| `pgbouncer.maxClientConn`                   | 500                            | Maximum number of client connections PgBouncer accepts.                                                                                   |
| `pgbouncer.mainPoolSize`                    | 10                             | Number of server connections for the main Appsemble database pool.                                                                        |
| `pgbouncer.defaultPoolSize`                 | 3                              | Number of server connections per app database pool.                                                                                       |
| `pgbouncer.maxDbConnections`                | 10                             | Maximum number of server connections PgBouncer opens per database.                                                                        |
| `pgbouncer.maxUserConnections`              | 80                             | Maximum number of server connections PgBouncer opens per database user across all pools, shared by the replicas.                          |
| `valkey`                                    |                                | Values passed into the bundled Valkey dependency chart.                                                                                   |
| `valkey.enabled`                            | `true`                         | Set this to false explicitly to use `externalValkey` instead of bundled Valkey.                                                           |
| `valkey.fullnameOverride`                   | `appsemble-valkey`             | The name used for the bundled Valkey service.                                                                                             |
| `valkey.auth.usersExistingSecret`           | `valkey`                       | The secret from which to read the bundled Valkey password.                                                                                |
| `appServingCacheTtl`                        | `300`                          | The TTL in seconds for cached app-serving metadata. Set this to `0` to disable the app-serving cache.                                     |
| `externalValkey.host`                       | `null`                         | The external Valkey host. Required when `valkey.enabled=false`.                                                                           |
| `externalValkey.port`                       | `6379`                         | The external Valkey port.                                                                                                                 |
| `externalValkey.username`                   | `default`                      | The external Valkey ACL username.                                                                                                         |
| `externalValkey.tls`                        | `false`                        | Whether to use TLS for the external Valkey connection.                                                                                    |
| `externalValkey.existingSecret`             | `null`                         | The secret from which to read the external Valkey password. Required when `valkey.enabled=false`.                                         |
| `externalValkey.passwordKey`                | `password`                     | The key in `externalValkey.existingSecret` containing the Valkey password.                                                                |
| `remote`                                    | `https://appsemble.app`        | The server to copy a block version from when an app uses one this server lacks. `null` disables it.                                       |
| `syncOrganizationBlocks`                    | `[]`                           | The organizations whose blocks are synchronized from `remote` on install and upgrade. See [Synchronizing blocks](#synchronizing-blocks).  |
| `securityEmail`                             | `security@appsemble.com`       | The default security contact email for reporting security vulnerabilities.                                                                |
| `uploadChunkSize`                           | `8388608`                      | The size in bytes of the chunks in which clients send large files. Keep it below the body limit of every proxy in front.                  |
| `uploadMaxSize`                             | `1073741824`                   | The largest file in bytes a client may send in chunks.                                                                                    |
| `verbosity`                                 | `0`                            | Log levels above `info`: 1 for `verbose`, 2 for `silly`. From `verbose` on, logs include sent emails with their links.                    |
| `rejectBreachedPasswords`                   | `false`                        | If `true`, reject new passwords that appear in the Have I Been Pwned Pwned Passwords data set.                                            |
| `ssrfAllowIpAddressList`                    | `[]`                           | Private IPs, CIDRs or host names apps may connect to. See [Connections to private addresses](#connections-to-private-addresses).          |
| `trustedCaBundle.configMap`                 | `''`                           | A ConfigMap with PEM certificates to trust. See [Private certificate authorities](#private-certificate-authorities).                      |
| `trustedCaBundle.key`                       | `ca-bundle.crt`                | The key in `trustedCaBundle.configMap` which holds the certificates.                                                                      |
| `disableRegistration`                       | `false`                        | If `true`, disable registration with email and password. Without a Studio login provider (`oauthSecret`) nobody new can get an account.   |
| `postgresSSL`                               | `true`                         | If `true`, establish the database connection over TLS. When PgBouncer is enabled, both DB hops use TLS.                                   |
| `quotas.appEmail.enabled`                   | `false`                        | If `true`, enable app email quotas.                                                                                                       |
| `quotas.appEmail.dailyLimit`                | `10`                           | The maximum number of emails an app can send per day.                                                                                     |
| `quotas.appEmail.alertOrganizationOwner`    | `false`                        | If `true`, send an email to the organization owner when the daily limit is reached.                                                       |
| `prometheusRule.enabled`                    | `false`                        | If `true`, deploy a PrometheusRule with alerts for server container restarts and high memory usage. Needs the prometheus-operator CRDs.   |
| `prometheusRule.labels`                     | `{ release: prometheus }`      | Extra labels for the PrometheusRule, so it matches the ruleSelector of the Prometheus instance.                                           |
| `s3.bucket`                                 | `''`                           | The single, pre-provisioned bucket for all app and block assets. When empty, buckets are created per app and for block assets.            |
| `s3.region`                                 | `us-east-1`                    | The region to sign object storage requests for.                                                                                           |
| `s3.pathStyle`                              | `true`                         | Whether to address buckets in the URL path instead of as a subdomain of the endpoint.                                                     |
| `blockAssets.publicUrl`                     | `''`                           | The public base URL of the object storage. When set, block assets are served from `<publicUrl>/<bucket>/<key>` instead of the API.        |
| `blockAssets.migration.enabled`             | `true`                         | Run the job that moves database-stored block assets to object storage after each install and upgrade.                                     |
| `blockAssets.migration.batch`               | `100`                          | The number of block assets that job migrates per database batch.                                                                          |
| `mailpit.enabled`                           | `true`                         | Set this to false explicitly to leave out the bundled Mailpit and its `mailpit.<ingress.host>` ingress rule.                              |
| `mailpit.mailpit.smtp.tls.secretName`       | `''`                           | The `kubernetes.io/tls` secret the bundled Mailpit serves SMTP with. Required while `mailpit.enabled` is true. See [Mailpit](#mailpit).   |
| `seaweedfs`                                 |                                | Values passed into the bundled SeaweedFS dependency chart.                                                                                |
| `seaweedfs.enabled`                         | `true`                         | Set this to false explicitly to bring your own S3 compatible object storage.                                                              |
| `seaweedfs.fullnameOverride`                | `appsemble-seaweedfs`          | The name used for the bundled SeaweedFS service.                                                                                          |
| `seaweedfs.s3.credentials.admin`            |                                | The `existingSecret`, `accessKeyKey` and `secretKeyKey` of the S3 credentials secret. SeaweedFS uses them as its admin credentials.       |
| `seaweedfs.allInOne.data.type`              | `persistentVolumeClaim`        | How the SeaweedFS data volume is provisioned. Use `emptyDir` for throwaway installations.                                                 |
| `seaweedfs.allInOne.data.size`              | `8Gi`                          | The size of the SeaweedFS data volume.                                                                                                    |
| `seaweedfs.allInOne.data.storageClass`      | `nil`                          | The storage class of the SeaweedFS data volume. Defaults to the cluster default.                                                          |
| `seaweedfs.allInOne.s3.createBuckets`       | `[]`                           | Buckets to create on install. Needed for the single bucket layout, where the server never creates one.                                    |
| `seaweedfs.s3.ingress.enabled`              | `false`                        | Expose the SeaweedFS S3 API through an ingress. Needed to serve block assets from `blockAssets.publicUrl`.                                |
| `seaweedfs.s3.ingress.host`                 | `nil`                          | The host name of the SeaweedFS S3 ingress.                                                                                                |
| `backups.enabled`                           | `true`                         | Deploy the CronJob that backs up the main and app databases to object storage.                                                            |
| `backups.bucket`                            | `appsemble-backups-exampleenv` | The pre-provisioned bucket to store database backups in.                                                                                  |
| `backups.filename`                          | `appsemble_backup`             | The prefix of the backup files before their timestamp.                                                                                    |
| `backups.host`                              | `nil`                          | The host of the backups object storage.                                                                                                   |
| `backups.port`                              | `443`                          | The port of the backups object storage.                                                                                                   |
| `backups.secure`                            | `true`                         | Whether to connect to the backups object storage over TLS.                                                                                |
| `backups.region`                            | `us-east-1`                    | The region to sign backup object storage requests for.                                                                                    |
| `backups.pathStyle`                         | `true`                         | Whether to address the backups bucket in the URL path instead of as a subdomain of the endpoint.                                          |
| `backups.existingSecret`                    | `backups-secret`               | The secret that holds the `access-key` and `secret-key` of the backups object storage.                                                    |
| `backups.tmpSizeLimit`                      | `8Gi`                          | The scratch space each database is dumped to before it is uploaded. Must exceed the gzipped dump of the largest database.                 |
| `assetsBackups.enabled`                     | `false`                        | Deploy the CronJob that syncs app assets to the backups object storage with rclone.                                                       |
| `assetsBackups.schedule`                    | `20 2 * * *`                   | The cron schedule of the asset backup job.                                                                                                |
| `assetsBackups.sourceEndpoint`              | `null`                         | The endpoint of the object storage to back up. Derived from the SeaweedFS values when unset.                                              |
| `assetsBackups.sourceRegion`                | `fsn1`                         | The region of the object storage to back up.                                                                                              |
| `assetsBackups.destinationRegion`           | `fsn1`                         | The region of the backups object storage.                                                                                                 |
| `assetsBackups.prefix`                      | `assets/app-buckets`           | The key prefix under `backups.bucket` to store asset backups in.                                                                          |
| `assetsBackups.verifyAfterSync`             | `true`                         | Verify each synced app against the backup after syncing.                                                                                  |
| `assetsBackups.maxDelete`                   | `2000`                         | The maximum number of objects a sync may delete from the backup of one app.                                                               |
| `assetsBackups.checkers`                    | `16`                           | The number of rclone checkers.                                                                                                            |
| `assetsBackups.transfers`                   | `8`                            | The number of parallel rclone transfers.                                                                                                  |
| `assetsBackups.archiveRetentionDays`        | `90`                           | How many days to keep objects that a sync replaced or deleted.                                                                            |
| `assetsBackups.enableMonthlyFullSnapshot`   | `true`                         | Copy the current backup into a monthly snapshot.                                                                                          |
| `assetsBackups.fullSnapshotDay`             | `1`                            | The day of the month to take the monthly snapshot on.                                                                                     |
| `assetsBackups.fullSnapshotRetentionMonths` | `12`                           | How many monthly snapshots to keep.                                                                                                       |

[sentry]: https://sentry.io

## Production durability recommendations

For production environments with significant asset storage in the bundled object store:

- set `seaweedfs.allInOne.data.size` to at least `50Gi`. SeaweedFS reclaims the space of deleted
  objects by vacuuming its volumes, so leave headroom above the live object size.
- set `seaweedfs.allInOne.data.storageClass` to a retained storage class (for Hetzner:
  `hetzner-volumes-retain`).
- set the SeaweedFS PVC annotation `helm.sh/resource-policy: keep`.
- set `seaweedfs.allInOne.resources.limits.memory` to at least `3Gi`. Idle usage stays near 110 MB,
  but a bulk ingest such as `s3-assets-restore.sh` runs eight parallel `rclone` transfers and holds
  around 1.5 GB of anonymous memory, which a `1Gi` limit ends in `OOMKilled`.
- raise `seaweedfs.volume.dataDirs[0].maxVolumes` above the number of apps. SeaweedFS keeps a
  separate set of volumes per bucket and the bucket per app layout gives every app its own bucket,
  one volume per bucket under the chart's `master.volume_growth` setting. Volumes are created on
  demand and stay sparse, so the ceiling costs nothing until it is used, but reaching it fails
  writes for new apps.
- give the CloudNativePG `Cluster` two or more instances on the same retained class, with a WAL
  archive and scheduled base backups, as described in the
  [PostgreSQL documentation](https://appsemble.app/docs/deployment/postgresql).
- keep `backup-production-data` enabled for logical database backups.
- enable `assetsBackups.enabled=true` for app-asset backups (incremental daily + monthly full
  snapshots).

Example:

```yaml
seaweedfs:
  allInOne:
    data:
      size: 50Gi
      storageClass: hetzner-volumes-retain
      annotations:
        helm.sh/resource-policy: keep
    resources:
      limits:
        memory: 3Gi
assetsBackups:
  enabled: true
  prefix: assets/app-buckets
  archiveRetentionDays: 90
  enableMonthlyFullSnapshot: true
  fullSnapshotDay: 1
  fullSnapshotRetentionMonths: 12
```

Recommended backup object layout within each environment backup bucket:

- SQL backups:
  - `sql/main/<filename>_<timestamp>.sql.gz`
  - `sql/apps/<app-id>/<filename>_<timestamp>.sql.gz`
- App asset backups:
  - `assets/app-buckets/current/app-<id>/...`
  - `assets/app-buckets/archive/<run-id>/app-<id>/...`
  - `assets/app-buckets/snapshots/<yyyy-mm-01>/app-<id>/...`

The backup jobs upload large objects in parts and abort an upload that fails. While the object
storage is unreachable the abort fails too, and the parts stay behind as an incomplete multipart
upload: invisible to listings, billed as storage. Set a lifecycle rule on the backups bucket with
`AbortIncompleteMultipartUpload` and `DaysAfterInitiation: 1`, which Hetzner Object Storage accepts,
so such parts are removed without manual action. The SQL dumps are never deleted by the job either:
add an `Expiration` rule on the `sql/` prefix with the number of days to keep them (appsemble.app
keeps 30).

To restore app asset backups, run `sh scripts/s3-assets-restore.sh` with `BACKUP_S3_*` pointing at
the backup object storage and `RESTORE_S3_*` pointing at the object storage to restore into. The
script restores `current` by default. Set `RESTORE_SOURCE=snapshot` and `SNAPSHOT_ID=<yyyy-mm-01>`
to restore a monthly full snapshot. By default it copies objects without deleting extra objects in
the target; set `DELETE_EXTRA=true` to make the target exactly match the backup source. On a
single-bucket installation, set `S3_BUCKET` to the same value as `s3.bucket` so each backup is
restored into its `apps/<id>/` prefix.

> Note: `helm.sh/resource-policy=keep` reduces Helm-driven deletion risk but does not replace
> backups.
