import { type OpenAPIV3 } from 'openapi-types';

export const PageEventsDefinition: OpenAPIV3.NonArraySchemaObject = {
  type: 'object',
  description: 'The events the page listens to.',
  additionalProperties: false,
  required: ['listen'],
  properties: {
    listen: {
      type: 'object',
      description: `A mapping of page actions to the events that trigger them.

The key is the name of an action in the \`actions\` of the page. The value is the name of an event
that is emitted on the same page. The action receives the data of the event. If several events are
emitted, the action handles them one at a time, in the order they were emitted.
`,
      minProperties: 1,
      additionalProperties: { type: 'string' },
    },
  },
};
