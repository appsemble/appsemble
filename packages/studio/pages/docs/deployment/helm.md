# Helm

## Prerequisites

- A working Kubernetes cluster
- [Helm](https://helm.sh)
- A PostgreSQL 17 or 18 server, see [PostgreSQL](/docs/deployment/postgresql) for running it with
  CloudNativePG
- (Optional) [Cert-manager](https://cert-manager.io) for automatic TLS certificate management

For installation, upgrades, values, and chart-specific caveats, use the
[Appsemble chart README](https://gitlab.com/appsemble/appsemble/-/tree/main/config/charts/appsemble).

The published chart is also available on
[Artifact Hub](https://artifacthub.io/packages/helm/appsemble/appsemble).

## Database migrations

The Helm chart runs database migrations automatically after each `helm install` and `helm upgrade`.

For operational migration checks and troubleshooting commands, use the chart documentation on
[Artifact Hub](https://artifacthub.io/packages/helm/appsemble/appsemble) (see section `Migrations`).

## Object storage

Appsemble keeps app assets and block assets in S3 compatible object storage. The chart bundles
SeaweedFS, and any S3 compatible store can replace it. The `s3.bucket` value selects one of two
layouts:

- **Bucket per app** (the default, used by appsemble.app): the server creates an `app-<id>` bucket
  for every app and an `appsemble-block-assets` bucket at runtime. The credentials must be allowed
  to create buckets and to set bucket policies.
- **Single bucket** (`s3.bucket` set): all objects live in one bucket you provision up front, app
  assets under `apps/<id>/` and block assets under `blocks/`. The credentials only need to read,
  write, delete and list objects in that bucket.

Pick the single bucket when the provider limits the number of buckets (Hetzner Object Storage), when
buckets are claimed through Kubernetes (an `ObjectBucketClaim` on OpenShift Data Foundation), or
when the credentials must stay least-privilege. The secret contract, provisioning steps per provider
and the commands that copy an existing installation into a single bucket are in the
[Appsemble chart README](https://gitlab.com/appsemble/appsemble/-/tree/main/config/charts/appsemble#object-storage).

## Valkey

The chart bundles one Valkey pod for the app-serving cache and the rate limits of e-mail
registration and app passwords. Its data is disposable, so the bundled pod has no persistent volume.
Create the `valkey` password secret before installing the chart. The server keeps serving requests
while Valkey is unavailable and reconnects when it returns.

To use a managed Valkey or Redis service, set `valkey.enabled=false` and configure
`externalValkey.host`, `port`, `username`, `tls`, `existingSecret` and `passwordKey`. The secret
must contain the external service's password. See the
[chart's Valkey setup](https://gitlab.com/appsemble/appsemble/-/tree/main/config/charts/appsemble#valkey)
for both secret contracts and an external service example.

## Provisioning

The chart can create an organization with a [service account](../studio/service-accounts.md) for CI
deployments, and optionally a first user, after each install and upgrade. It reads their credentials
from a Kubernetes secret, so the Helm values hold none. See the
[chart's provisioning settings](https://gitlab.com/appsemble/appsemble/-/tree/main/config/charts/appsemble#provisioning).

## Cert-manager

Cert-manager is manages TLS certificates in Kubernetes. It can be used to automatically provision
and renew certificates for your Appsemble installation.

To install cert-manager, run the following commands
[from the official instructions](https://cert-manager.io/docs/installation/helm/#option-2-install-crds-as-part-of-the-helm-release)

```sh copy
helm repo add jetstack https://charts.jetstack.io
helm repo update
helm install cert-manager jetstack/cert-manager \
  --create-namespace \
  --namespace cert-manager \
  --version v1.8.0 \
  --set 'installCRDs=true'
```

With cert-manager installed, you can configure it to use, for example, Let’s Encrypt via
[ACME](https://cert-manager.io/docs/configuration/acme/) and
[Issuer resources](https://cert-manager.io/docs/concepts/issuer/) to automatically provision and
renew certificates for your Appsemble installation.

Example `ClusterIssuer` for Let’s Encrypt:

```yaml
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt-prod
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    email: your-email-here@example.com
    privateKeySecretRef:
      name: letsencrypt-prod # you don't need to create this secret, cert-manager will create it
    solvers:
      - http01:
          ingress:
            class: nginx
        selector:
          dnsZones: # certificates for example.com and *.example.com
            - example.com
      - http01:
          ingress:
            class: nginx
        selector:
          dnsNames:
            - example.com # a certificate for example.com
            - subdomain.example.com
            - '*.example.com' # you can also use wildcards here
```

If you have DNS managed by a supported provider, you can use the DNS01 challenge type instead of
HTTP01. See the [DNS01 challenge](https://cert-manager.io/docs/configuration/acme/dns01/)
documentation for more information.

After cert-manager is installed, it will generate secrets with the TLS certificates. Those follow
the naming convention `<ingress-name>-tls` and `<ingress-name>-tls-wildcard`. In the helm chart,
ingresses are usually named after the release name, so if you installed Appsemble as `my-appsemble`,
the secrets will be named `my-appsemble-tls` and `my-appsemble-tls-wildcard`.

```sh
helm install my-appsemble oci://registry.gitlab.com/appsemble/appsemble/charts/appsemble \
--set "ingress.clusterIssuer=letsencrypt-prod" \
--set "ingress.enabled=true" \
--set "ingress.host=example.com" \
--set "ingress.tls=true" \
--set "ingress.tlsSecretName=my-appsemble-tls" \
--set "ingress.tlsWildcardSecretName=my-appsemble-tls-wildcard"
# ...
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

## Use HTTPS configured elsewhere

If you’re not using `cert-manager` and can’t add the `ingress.tls`, `ingress.tlsSecretName`, and
`ingress.tlsWildcardSecretName` values (e.g. your TLS is configured at the ingress controller level,
or you’re using a service like Cloudflare), you can force Appsemble to use HTTPS as the protocol for
URLs by setting the `forceProtocolHttps` value to `true`.

```sh
helm install my-appsemble oci://registry.gitlab.com/appsemble/appsemble/charts/appsemble \
--set "forceProtocolHttps=true"
# ...
```
