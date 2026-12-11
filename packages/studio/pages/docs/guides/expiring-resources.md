# Expiring resources

There are some use cases where resources should be removed automatically after a set period of time.
This can be done by setting the `expires` property. This property contains a string describing how
long it takes for a resource to be considered expired.

For example:

```yaml validate resources-snippet
resources:
  expiring-resource:
    schema:
      type: object
      additionalProperties: false
      properties:
        name:
          type: string
    expires: 1d 12h # resource will expire in 36 hours
```

In the above example, a resource will be removed 36 hours after it was created, unless this was
otherwise specified.

Once a resource has expired, the daily cleanup deletes it permanently, together with its history and
its assets, including the asset files in storage. This also applies to a resource that was deleted
before it expired.

The [delete triggers](./resource-referencing.md#triggers) of resources that reference an expired
resource apply as they do to any other delete. Referencing resources with cascade delete are deleted
permanently with it, also when they were deleted before. Cascade update clears their reference. A
trigger without a cascading strategy keeps the expired resource as long as resources reference it.

The syntax used for `expires` supports the following units which can be combined:

```
seconds (s, sec)
minutes (m, min)
hours (h, hr)
days (d)
weeks (w, wk)
months
years (y, yr)

Examples:
1h20m - 1 hour and 20 minutes
2 hr 20 min - 2 hours and 20 minutes
1y 22w 40min - 1 year, 22 weeks, and 40 minutes
```

The exact time at which the resource will expire will be listed under the `$expires` property when
fetching or updating a resource. The exact date and time of when the resource will be expired can
also be manually set by including the `$expires` property with a valid ISO 8601 date/time value.

> Note: When adding `expires` to a resource, this will not be retroactively applied to existing
> resources. These resources can be updated to have an expiration date set by updating the resource
> and including the `$expires` property.

## Expiring after a date

A resource can also expire a set time after a date of its own, such as the date a loan is returned.
Set `after` to a time string and `from` to the name of the property that holds the date:

```yaml validate resources-snippet
resources:
  loan:
    schema:
      type: object
      additionalProperties: false
      required: [item]
      properties:
        item:
          type: string
        returned:
          type: string
          format: date
    expires:
      after: 31d # a loan expires 31 days after the start of the day it is returned
      from: returned
```

The property must be a string with format `date` or `date-time`. A date counts from its start in
UTC, so a loan returned on 10 March expires at the start of 10 April. The property may be optional:
a resource without a value does not expire until it gets one. The expiry is computed again whenever
the property is written, and removing the value removes the expiry. A resource whose date lies more
than `after` in the past expires at once. `$expires` in a request does not change the expiry of
these resources: to give existing resources an expiry, write their date property again.
