# API

The Appsemble API is defined using OpenAPI 3. The SwaggerUI API explorer can be found
[here](/api-explorer).

**Note**: Appsemble is still under active development. API calls may change in breaking ways.

## Authorization

For third party clients, Appsemble uses the OAuth2 client credentials grant type. For example the
official [Appsemble CLI](https://www.npmjs.com/package/@appsemble/cli) client credentials to
authenticate.

Appsemble client credentials can be registered under
[client credentials](/settings/client-credentials) in user settings. Registering client users will
output the client id and client secret as `client_id:client_secret`.

Personal client credentials act as the user who registered them. For CI pipelines and other
automation on behalf of an organization, use the client credentials of a
[service account](../studio/service-accounts.md).

When you sign in through your organization's [single sign-on](../studio/organizations.mdx), the
identity provider authorizes new personal client credentials for offline access. They keep working
after you sign out, until the provider ends that authorization; the client credentials settings then
show that you need to register new ones.

The client credentials may be used to request an access token. They need to be joined using a colon
(`:`) and encoded as base64.

For example, in NodeJS the client credentials can be encoded as base64 as follows:

```js copy
const [clientId, clientSecret] = clientCredentials.split(':');
const encoded = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
```

An example request:

```http
POST /oauth2/token HTTP/1.1
Accept: application/json
Authorization: Basic {encoded}
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&scope={my_scope}
```

This will return the following response:

```json
{
  "access_token": "your.access.token",
  "expires_in": 3600,
  "token_type": "bearer"
}
```

The access token in the response can be used as a bearer HTTP header to authorize the request. For
example to query the resources of an app:

```http
POST /api/apps HTTP/1.1
Accept: application/json
Authorization: Bearer your.access.token
Content-Type: multipart/form-data; boundary=serighfcjqwopeh

--serighfcjqwopeh--
Content-Disposition: form-data; name="app"

{
  "name": "Empty",
  "defaultPage": "Page A"
  "pages": [
    {
      "name": "Example Page A",
      "blocks": [
        {
          "type": "action-button",
          "version": "0.42.9",
          "parameters": {
            "icon": "plus"
          },
          "actions": {}
        }
      ]
    }
  ]
}
--serighfcjqwopeh
Content-Disposition: form-data; name="OrganizationId"

appsemble
--serighfcjqwopeh
```

## Creating a resource that is safe to repeat

A client that sends `POST /api/apps/{appId}/resources/{resourceType}` again, because it didn’t
receive the response, creates a second resource. To prevent this, generate a UUID and create the
resource under that ID:

```http
PUT /api/apps/1/resources/note/0f8fad5b-d9cb-469f-a165-70867728950e HTTP/1.1
Authorization: Bearer your.access.token
Content-Type: application/json
If-None-Match: *

{ "title": "Buy milk" }
```

The UUID is the `id` of the resource from then on. Use it in the same places as a numeric ID, for
example in the filter `id eq '0f8fad5b-d9cb-469f-a165-70867728950e'`.

| Status | Meaning                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------- |
| `201`  | The resource was created. The response contains the resource and its `ETag`.                      |
| `412`  | The ID is in use, with the code `RESOURCE_ALREADY_EXISTS`. An earlier request created it.         |
| `410`  | The resource was created earlier and has been deleted. This applies until 90 days after deletion. |

The request requires an authenticated client with the permission to create resources of this type,
and creates a single resource from a JSON body. A demo app forgets deleted resources immediately, so
their IDs can be used again. Resource types that have [references](./resource-referencing.md), or
that other resource types or app member properties refer to, only support numeric IDs.
