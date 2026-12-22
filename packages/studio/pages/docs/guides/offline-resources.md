# Offline resources

By default, resources are stored on the server. An app can also keep resources on the device of the
user. They work without a connection and without an account, which suits apps such as personal notes
or a shopping list.

## Table of Contents

- [Usage](#usage)
- [Queries](#queries)
- [Responding to changes](#responding-to-changes)
- [Limitations](#limitations)

## Usage

Set `offline` on the resource definition. The app needs no `security` definition to use the
resource. For example, this app keeps a list of notes:

```yaml copy validate
name: Notes
defaultPage: Notes

resources:
  note:
    offline: true
    schema:
      type: object
      additionalProperties: false
      required: [title]
      properties:
        title:
          type: string

pages:
  - name: Notes
    blocks:
      - type: form
        version: 0.42.8
        parameters:
          fields:
            - name: title
              type: string
              label: Title
        actions:
          onSubmit:
            type: resource.create
            resource: note
      - type: data-loader
        version: 0.42.8
        actions:
          onLoad:
            type: resource.query
            resource: note
        events:
          listen:
            refresh: resource:note:changed
          emit:
            data: notes
      - type: table
        version: 0.42.8
        parameters:
          fields:
            - value: { prop: title }
              label: Title
        events:
          listen:
            data: notes
```

The actions `resource.create`, `resource.get`, `resource.query`, `resource.count`, `resource.patch`,
`resource.update` and `resource.delete` then work the same as for other resources, including schema
validation, default values, `$created`, `$updated` and `$etag`. If the device can't store the data,
for example because it is full, the action runs its `onError`.

The ID of an offline resource is a UUID, a text such as `c1a4a3ee-6b2f-4cd5-9d53-8a4f8f3f2c11`.

The data belongs to one browser on one device. Other people who use that browser can see it, and it
is lost when the user clears the data of the browser.

## Queries

Queries support `$filter`, `$orderby`, `$select`, `$top` and `$skip`. A filter can compare the
properties of the resource, `id`, `$created` and `$updated` with a value, combine comparisons with
`and`, `or` and `not`, and use `contains`, `startswith`, `endswith`, `tolower` and `toupper`. The
action fails if a query uses anything else, such as a nested property.

Without `$orderby`, or when sorting by `id`, the oldest resource comes first. Text is sorted in the
language of the app.

## Responding to changes

After an action changes a resource, the app emits the event `resource:<name>:changed` on the page.
It does so for offline resources and for resources on the server. A change to an offline resource is
also emitted in the other tabs that show the app.

In the example above, the `data-loader` block listens to this event, so the table always shows the
latest notes.

The event has the following data:

- `resourceIds`: The IDs of the resources the action wrote or deleted. The server may have skipped
  some of them, or have changed others along with them, so treat the event as a sign to load the
  data again.
- `local`: Whether a block that is still shown on this page made the change.

For a form that saves every edit, let the page [listen](./events.md#page-listeners) to the form's
`change` event. Save only `lastChanged`, the field the user edited, and return
`{ savedField: fieldName }` after saving it. Use the form's `onLoad` action to load the record and
its `refresh` event to reload it when `local` is false. The form preserves edited fields until their
saves complete successfully.

```yaml copy
pages:
  - name: Note
    parameters: [id]
    events:
      listen:
        onNoteEdited: noteEdited
        onNoteChanged: resource:note:changed
    actions:
      onNoteEdited:
        type: condition
        if: { equals: [{ prop: lastChanged }, title] }
        then:
          type: resource.patch
          resource: note
          id: { prop: [values, id] }
          body: { object.from: { title: { prop: [values, title] } } }
          remapAfter: { object.from: { savedField: title } }
      onNoteChanged:
        type: condition
        if: { not: [{ prop: local }] }
        then:
          type: event
          event: refreshNote
    blocks:
      - type: form
        version: 0.42.8
        parameters:
          hideSubmitButton: true
          fields:
            - name: id
              type: hidden
            - name: title
              type: string
        actions:
          onLoad:
            type: resource.get
            resource: note
        events:
          listen:
            refresh: refreshNote
          emit:
            change: noteEdited
```

The [Shopping list](https://gitlab.com/appsemble/appsemble/-/tree/main/apps/shopping-list) app is a
complete example.

## Limitations

- An app with a `security` definition can't have offline resources.
- Offline resources don't support assets, references, views, groups, history, expiration,
  positioning, unique properties, notifications, or custom URLs and methods.
- Actions change one resource at a time.
- Cron jobs and webhooks run on the server, so they can't use offline resources.
