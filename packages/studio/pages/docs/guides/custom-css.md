# Custom CSS

Custom styling is supported using a hierarchical model by allowing developers to upload CSS which
gets injected during the runtime of an application.

## Table of Contents

- [Hierarchy](#hierarchy)
- [Applying themes for an application](#applying-themes-for-an-application)
- [Applying themes to specific blocks or pages](#applying-themes-to-specific-blocks-or-pages)
- [Appsemble classes](#appsemble-classes)
- [Appsemble CSS functions](#appsemble-css-functions)
- [Using the CLI](#using-the-cli)

## Hierarchy

<span class="is-pulled-right"></span>

```mermaid
graph TD
    A(Block / Core style);
    A --> B(Shared style)
    B --> C["Default style (Bulma CSS)"]
```

**Core** styling gets applied to any part of an Appsemble application not related to a block, such
as the navigation bar, side menu, login view, message toasts, etc. The styling applied to the core
modules _do not_ get applied to blocks.

**Block** styling gets applied to a specific block.

**Shared** styling gets applied to each individual block, as well as the Appsemble core. This is
useful for applying styles to elements that can appear in both the core modules and blocks such as
input fields. It can also be used to apply [CSS variables][css-variables].

> **Note**: Block styling can currently only be created by externally uploading the app
> [using the cli](#using-the-cli).

## Applying themes for an application

Open the Appsemble studio located at the base URL of Appsemble. Login and create your first app.
Within the editor, tabs for `shared` and `core` are available. These tabs contain the current
styling for these modules. Tabs containing styling for specific blocks are automatically added and
removed depending on which blocks are used within the app definition.

To preview a style change, simply enter CSS in the corresponding tabs and press the `Publish`
button.

Example shared styling:

```css copy
.input,
.button {
  border-radius: 0;
  box-shadow: 5px 5px #888888;
  font-family: serif;
}
```

Example core styling:

```css copy
.navbar {
  background-color: var(--primary-color) !important;
}

.navbar-item {
  color: var(--primary-color-invert) !important;
  padding: 0 !important;
}
```

Example block styling for `@appsemble/form`:

```css copy
form {
  max-width: initial !important;
  padding: 0 !important;
}

.field.is-horizontal {
  box-sizing: border-box;
  max-width: 100vw;
  padding: 0.5em 1em;
}
```

## Applying themes to specific blocks or pages

Specific pages and elements can be styled in the core styling by using the `data-` attributes that
are applied to pages. Each page has a `data-path` and a `data-path-index` attribute. The `data-path`
is a unique path calculated using Appsemble’s normalization function that represents a page or a
block. For example, it could be `data-path="pages.example-page"`. `data-path-index` is the same,
except it uses the index of the page. For example, `data-path-index="pages.0"`.

To target this using CSS:

```css copy
[data-path='pages.example-page'] {
  background-color: red;
}
```

The blocks within a page also have their own data properties applied to them. These are `data-path`,
`data-path-index` and `data-block`. The property `data-path` looks similar to `data-path` on pages
with `.blocks.` being added followed by the index number of the block such as:
`pages.example-page.blocks.1` for the second block on the first page. The `data-path-index` property
is the same as `data-path` using the index of the page instead of the page’s internal name. The
`data-block` property contains the full name of the block. Both of these can be combined to target
specific blocks on specific pages.

```css copy
/* List blocks have a yellow background. */
[data-block='@appsemble/list'] {
  background-color: yellow;
}

/* List blocks on the first page have a blue background. */
[data-path-index='pages.0'] [data-block='@appsemble/list'] {
  background-color: blue;
}
```

A page often uses the same block type in several roles. To style one of those instances, give the
block definition a `name`. The name is lower case and hyphen separated, and is rendered as a
`data-block-name` attribute on the block. Where `data-path` targets a block by its position, so the
selector shifts when a block is inserted or removed and changes when the page is renamed, a name
stays with the block. A name is unique within the page, tab or step the block belongs to, so the
same name may be reused elsewhere to style the same role everywhere with one rule.

```yaml copy
blocks:
  - type: markdown
    version: 0.42.9
    name: screen-title
    parameters:
      content: '# Welcome'
```

```css copy
[data-block-name='screen-title'] {
  text-align: center;
}
```

At the current state Appsemble doesn’t support theming of specific parts of the block elements. As
an example, it is possible to change list block’s background color but changing styling of list
elements wouldn’t be possible. Such approach is currently only supported within the form block due
to inner elements of the form block also generating unique paths by Appsemble’s normalization
function.

Even though direct theming and styling for inner elements of the blocks is not available via the
Appsemble editor it still allows to use CSS combinators, separators and selectors.

```css copy
/* Allows changing background color of the list within the tabs menu */
.tabs > ul {
  background-color: #f8f8f8;
}
```

It also is possible to add block overrides but such functionality is not present through the
Appsemble editor. If the app is being developed via Appsemble CLI index.css file can be created for
every block used within the app and block’s CSS being adjusted directly for this specific app.

## Appsemble classes

In addition to Bulma classes, Appsemble has defined the following classes in the core part of
Appsemble.

| CSS Class               | Context               | Description                             |
| ----------------------- | --------------------- | --------------------------------------- |
| `.bottom-nav`           | Bottom app navigation | The container element.                  |
| `.bottom-nav-item`      | Bottom app navigation | A navigation list item.                 |
| `.bottom-nav-item-link` | Bottom app navigation | A link inside a list item.              |
| `.appsemble-login`      | The login page        | A container element for the login page. |

### Built-in pages

Every built-in page renders a single root element that carries the name of the page and the state it
is in. The regions of the page carry the name of the grid area they belong to. These attributes are
part of the public API of Appsemble, so they may be used as selectors in custom CSS.

| Attribute                   | Element              | Description                            |
| --------------------------- | -------------------- | -------------------------------------- |
| `data-appsemble-page`       | The page root        | The name of the built-in page.         |
| `data-appsemble-page-state` | The page root        | The state the page is currently in.    |
| `data-grid-area`            | A region of the page | The grid area the region is placed in. |

The regions are `title`, an optional heading that renders the name of the page, and `content`,
everything else the page renders for its current state. The `title` region is only rendered if the
[`layout.builtinPages`](../reference/app.mdx#-app-layout-definition) grid layout of the app names
it. The layout may also name `resend-banner` and `bottom-navigation` to place the banner that asks
to verify the email address and the bottom navigation inside the grid; those keep their own
selectors (`.message` and `.bottom-nav`) rather than a `data-grid-area` attribute.

The following pages exist. A page is only mounted if its condition holds.

| Page name         | Route             | States                                                       | Mounted                                                                          |
| ----------------- | ----------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `login`           | `/Login`          | `form`, `demo`, `permission-error`                           | Logged out, and the app has no custom `Login` page or demo login is enabled      |
| `login`           | any route         | `totp`, `totp-setup`                                         | A login is waiting for its TOTP step                                             |
| `register`        | `/Register`       | `form`                                                       | Logged out, and the app has no custom `Register` page                            |
| `reset-password`  | `/Reset-Password` | `form`, `success`                                            | Always                                                                           |
| `edit-password`   | `/Edit-Password`  | `form`, `success`                                            | Always                                                                           |
| `verify`          | `/Verify`         | `loading`, `success`, `error`                                | Always                                                                           |
| `app-invite`      | `/App-Invite`     | `loading`, `error`, `accepted`, `declined`, `member`, `form` | Always                                                                           |
| `group-invite`    | `/Group-Invite`   | `loading`, `error`, `accepted`, `declined`, `form`           | Logged in                                                                        |
| `settings`        | `/Settings`       | `default`                                                    | Always                                                                           |
| `feedback`        | `/Feedback`       | `form`                                                       | A Sentry DSN is configured                                                       |
| `debug`           | `/debug`          | `default`                                                    | Always                                                                           |
| `openid-callback` | `/Callback`       | `error`                                                      | The OAuth2 login failed                                                          |
| `page-error`      | any page route    | `not-found`                                                  | The app sets `notFoundPage: true`, and the URL matches no page or its parameters |
| `page-error`      | any page route    | `permission`                                                 | Logged in, and no page of the app is allowed for the member                      |
| `page-error`      | any page route    | `session-refused`                                            | The session of a member ended in an app with offline resources                   |

```css copy
[data-appsemble-page='login'] [data-grid-area='title'] {
  text-transform: uppercase;
}
```

## Appsemble CSS functions

Appsemble supports the following CSS functions to simplify referencing app-specific data.

### `asset()`

The `asset()` function can be used to reference app assets. It can be used wherever a URL is
expected.

```css copy
.my-class {
  background-image: asset('hero-bg');
}
```

For more information, see the [assets documentation](../app/assets.md#custom-css).

## Using the CLI

Themes may also be uploaded as part of an app via the CLI. To do this, create a directory named
`theme` inside the app directory. Within the `themes` directory the core style goes into
`core/index.css`, shared style into `shared/index.css` and block styling into
`@<organizationId>/<blockId>/index.css`. An example app theme file structure could look like this:

```
my-app/
├── app-definition.yaml
└── theme/
    ├── @appsemble/
    │   └── form/
    │       └── index.css
    ├── core/
    │   └── index.css
    └── shared/
        └── index.css
```

Themes uploaded using the CLI support CSS modules. This means CSS can be imported using the
following syntax:

```css copy
@import 'other-file.css';
```

To do even more advanced CSS transformations a custom `postcssrc` file can be created. See
[`postcss-load-config`][] for details.

[css-variables]: https://developer.mozilla.org/en-US/docs/Web/CSS/Using_CSS_variables
[`postcss-load-config`]: https://github.com/michael-ciniawsky/postcss-load-config

## Related subjects

- [Styling](../app/styling.md)
- [Theming](theming.md)
