# Assets

Assets can be used to store binary data. Typically, this is used for images, videos, audio fragments
or documents. They can be used by app creators, content managers who use Appsemble Studio and end
users of the app.

## Table of Contents

- [Introduction](#introduction)
- [Image delivery](#image-delivery)
- [Resources](#resources)
- [Studio](#studio)
- [CLI](#cli)
- [Custom CSS](#custom-css)
- [Clonable assets](#clonable-assets)
- [SDK](#sdk)
- [Security](#security)

## Introduction

Assets consist of binary data, an auto-generated ID, and optionally a name. The asset can be
referenced in the API by its ID or name. The name must be unique within the app. Assets can’t be
changed. In order to change them, they need to be deleted and uploaded again.

Assets can typically be used for 2 use cases:

- To link binary data to a [resource](resources.md).
- To store static app assets that can be referenced in the app definition or custom CSS.

## Image delivery

Uploaded asset binaries remain unchanged in storage. Public image requests return cached derivatives
encoded as JPEG, or WebP when the source has transparency: a resized derivative when a smaller width
and height are requested, otherwise the image capped to 1024px on its longest edge. The original
upload stays available for Studio downloads, export and future reprocessing when that is needed.

## Resources

When creating a resource, it’s possible to link binary assets to it. These assets are unnamed. For
more information, see the [resource assets](resources.md#assets) guide.

## Studio

Assets can be viewed, downloaded, uploaded and deleted from the _Details_ side menu of a single app
view, given that the user has the correct permissions. When uploading an asset, a name can be
entered through which the asset can be referenced in the API.

## CLI

Assets can be uploaded using the [Appsemble CLI](../packages/cli.md#assets).

```sh
appsemble asset publish --app-id "$MY_APP_ID" path/to/example.png
```

By default, the base name of the file will be used as the asset name. I.e. the asset created using
the command above, would be named _“example”_.

Assets can also be uploaded alongside an app.

Executing the `appsemble app publish` command with the `--assets` flag will publish the assets
currently in the assets directory of the app with their `seed` property set to `true`.

Executing the `appsemble app update` command with the `--assets` flag compares the files in the
assets directory of the app to the named assets of the app. An asset keeps its ID if its content and
`clonable` value match the local file. A kept asset also keeps its filename and MIME type, so a file
renamed from `data.txt` to `data.json` with the same content is still served as `text/plain`. Any
other asset is replaced by the local file, even if it was uploaded in Appsemble Studio. A named
`seed` asset without a local file is deleted, other assets stay. The command stops with an error
before changing anything if two files normalize to the same asset name, or if a file name normalizes
to an empty name. If sending a file fails, the command stops with an error and keeps the asset it
replaces. If the server refuses a file it received, the command stops after it deleted that asset.

Demo apps skip this comparison: all of their `seed` assets are deleted and every file in the assets
directory is uploaded again. The asset API of a demo app only reaches its `ephemeral` copies, which
get a new ID each time they are reseeded.

`seed` assets and `ephemeral` assets behave the same way as
[seed resources and ephemeral resources](../guides/sharing-resources.md).

## Custom CSS

Assets can be referenced in custom CSS using the `asset()` function. This function can be used
wherever a URL is expected, such as in `background-image` or `font-face`.

The `asset()` function takes a single quoted string, which is either:

- An asset name or id, such as `asset('hero-bg')`, resolving to
  `url('/api/apps/{appId}/assets/hero-bg')`.
- An app asset path, such as `asset('/api/apps/123/assets/hero-bg')`, resolving to the same asset on
  the app the stylesheet belongs to. The app id in the path is replaced, so stylesheets copied
  between apps keep working. A query string and fragment are preserved.

```css copy
.my-class {
  background-image: asset('hero-bg');
  border-image: asset('/api/apps/123/assets/border?width=10');
}
```

App asset paths written as a plain URL are rewritten the same way, so
`url('/api/apps/123/assets/hero-bg')` also resolves to an asset of the app the stylesheet belongs
to.

Anything else is rejected: the stylesheet is refused when it is uploaded, rather than resolving to a
broken URL. This includes references containing a path separator or an escaped one, absolute URLs,
and data URIs. To reference an image hosted elsewhere, use `url()` with the absolute URL instead,
which is left untouched.

## Clonable assets

In template apps, which can be cloned into a new app, some assets should be transferable to the new
app. We can mark those assets with the clonable property. This can be achieved by using the
`--clonable` flag in the `appsemble asset publish` command or the `--assets-clonable` tag in the
`appsemble app publish` and `appsemble app update` commands.

## Large files

`appsemble asset publish`, `appsemble app publish` and `appsemble app update` send a file larger
than 8 MiB in resumable chunks, so a proxy in front of Appsemble that refuses large request bodies
lets it through. Set the size of the chunks with `--chunk-size`, below the body limit of the proxy.

Apps and the Studio use the chunk size the server is configured with. When apps create, update or
patch resources, and on the assets and resources pages of the Studio, they send the largest files in
chunks until the rest of the request fits in one chunk.

A chunk that fails is sent again from where the server left off, for about two minutes, so an upload
outlasts a restart of the server or a brief loss of the network.

## SDK

The Appsemble SDK allows block developers to resolve asset links using the `asset()` utility. Block
developers are encouraged to embrace this API. This way app developers can simply pass asset IDs or
URLs into block parameters or resources, without worrying about where binary data comes from.

```ts
bootstrap(({ utils }) => {
  // Logs for example https://appsemble.app/api/apps/1/assets/my-asset
  console.log(utils.asset('my-asset'));

  // Logs https://example.com/image.png
  console.log(utils.asset('https://example.com/image.png'));
});
```

## Security

Assets can be referenced from a public API endpoint. The IDs are generated using UUID version 4,
which is cryptographically secure, but the endpoints don’t require any further authentication. If
named, assets can be referenced by their name. It’s not recommended to use the asset API for
sensitive information.
