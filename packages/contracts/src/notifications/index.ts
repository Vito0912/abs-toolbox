import { absEventRegistry, absCompatibilityEventNames } from '../abs-ws/index.js';
import { z } from 'zod';
import { domainEventSchema } from '../domain/index.js';
import type { NotificationEventDefinition, NotificationVariable } from './types.js';
export type { NotificationEventDefinition, NotificationVariable } from './types.js';

export const notificationEventTypes = [
  'abs.user.playback.started',
  'abs.user.media.finished',
  'abs.library.item.added',
  'toolbox.smart-list.reconciled',
  'toolbox.abs.connection.changed',
  'toolbox.conversion.succeeded',
  'toolbox.conversion.failed',
] as const;
export const notificationEventTypeSchema = z
  .string()
  .min(1)
  .refine(
    (value) =>
      notificationEventTypes.some((type) => type === value) ||
      /^abs\.socket\.[A-Za-z0-9_.:-]+$/.test(value),
    'Choose an event or a custom WebSocket event',
  );
const common: NotificationVariable[] = [
  { path: 'server.id', label: 'Server ID', example: 'server' },
  { path: 'server.name', label: 'Server name', example: 'Home ABS' },
  { path: 'event.type', label: 'Event type', example: '' },
  { path: 'event.serverId', label: 'Event server ID', example: 'server' },
  { path: 'event.occurredAt', label: 'Event time', example: '2026-01-01T00:00:00.000Z' },
];
const media: NotificationVariable[] = [
  { path: 'media.title', label: 'Book title', example: 'Dune' },
  { path: 'media.author', label: 'Author', example: 'Frank Herbert', optional: true },
  { path: 'media.libraryId', label: 'Library ID', example: 'library', optional: true },
  { path: 'media.library.name', label: 'Library name', example: 'Audiobooks', optional: true },
];
const user: NotificationVariable[] = [
  { path: 'user.id', label: 'User ID', example: 'user' },
  { path: 'user.username', label: 'Username', example: 'Alice', optional: true },
];
const session: NotificationVariable[] = [
  { path: 'media.duration', label: 'Duration (seconds)', example: 3600, optional: true },
  { path: 'session.id', label: 'Session ID', example: 'session', optional: true },
  { path: 'session.device', label: 'Device', example: 'Phone', optional: true },
];
const derivedNotificationEvents: readonly NotificationEventDefinition[] = [
  {
    eventType: 'abs.user.playback.started',
    label: 'Playback started',
    filters: ['libraryId', 'userId'],
    variables: [...common, ...media, ...user, ...session],
  },
  {
    eventType: 'abs.user.media.finished',
    label: 'Book finished',
    filters: ['libraryId', 'userId'],
    variables: [...common, ...media, ...user, ...session],
  },
  {
    eventType: 'abs.library.item.added',
    label: 'New audiobook',
    filters: ['libraryId'],
    variables: [...common, ...media],
  },
  {
    eventType: 'toolbox.smart-list.reconciled',
    label: 'Smart Collection updated',
    filters: ['libraryId'],
    variables: [
      ...common,
      { path: 'smartList.id', label: 'Collection ID', example: 'list' },
      { path: 'smartList.name', label: 'Collection name', example: 'Favorites' },
      { path: 'smartList.libraryId', label: 'Library ID', example: 'library', optional: true },
      { path: 'smartList.addedCount', label: 'Books added', example: 2 },
      { path: 'smartList.removedCount', label: 'Books removed', example: 1 },
      { path: 'smartList.memberCount', label: 'Total books', example: 84 },
    ],
  },
  {
    eventType: 'toolbox.abs.connection.changed',
    label: 'Toolbox connection to ABS changed',
    filters: ['userId'],
    variables: [
      ...common,
      ...user,
      { path: 'event.connected', label: 'Connected', example: true },
      { path: 'event.connectionKind', label: 'Socket kind', example: 'admin' },
      { path: 'event.socketUserId', label: 'Socket user ID', example: 'admin' },
      { path: 'event.validation', label: 'Payload validation', example: 'valid' },
    ],
  },
  {
    eventType: 'toolbox.conversion.succeeded',
    label: 'Toolbox conversion succeeded',
    filters: ['libraryId'],
    variables: [
      ...common,
      ...media,
      { path: 'conversion.source.codec', label: 'Source codec', example: 'mp3' },
      {
        path: 'conversion.source.bitrateKbps',
        label: 'Source bitrate (kbps)',
        example: 128,
        optional: true,
      },
      { path: 'conversion.source.channels', label: 'Source channels', example: 2, optional: true },
      { path: 'conversion.target.codec', label: 'Output codec', example: 'opus' },
      { path: 'conversion.target.bitrateKbps', label: 'Output bitrate (kbps)', example: 64 },
      { path: 'conversion.target.channels', label: 'Output channels', example: 2 },
    ],
  },
  {
    eventType: 'toolbox.conversion.failed',
    label: 'Toolbox conversion failed',
    filters: ['libraryId'],
    variables: [
      ...common,
      ...media,
      { path: 'conversion.error', label: 'Error', example: 'Example failure', optional: true },
    ],
  },
];

function schemaExample(schema: unknown): unknown {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable)
    return schemaExample(schema.unwrap());
  if (schema instanceof z.ZodDefault) return schemaExample(schema.removeDefault());
  if (schema instanceof z.ZodUnion) return schemaExample(schema.options[0]);
  if (schema instanceof z.ZodObject)
    return Object.fromEntries(
      Object.entries(schema.shape as Record<string, z.ZodTypeAny>).map(([key, value]) => [
        key,
        schemaExample(value),
      ]),
    );
  if (schema instanceof z.ZodArray) return [schemaExample(schema.element)];
  if (schema instanceof z.ZodLiteral) return schema.value;
  if (schema instanceof z.ZodEnum) return schema.options[0];
  if (schema instanceof z.ZodString) return 'Example';
  if (schema instanceof z.ZodNumber) return 1;
  if (schema instanceof z.ZodBoolean) return true;
  if (schema instanceof z.ZodRecord) return {};
  return null;
}

function schemaVariables(
  schema: unknown,
  path = 'payload',
  optional = false,
): NotificationVariable[] {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable)
    return schemaVariables(schema.unwrap(), path, true);
  if (schema instanceof z.ZodDefault)
    return schemaVariables(schema.removeDefault(), path, optional);
  if (schema instanceof z.ZodObject)
    return Object.entries(schema.shape as Record<string, z.ZodTypeAny>).flatMap(([key, value]) =>
      schemaVariables(value, `${path}.${key}`, optional),
    );
  if (schema instanceof z.ZodUnion)
    return schema.options.flatMap((option: unknown) => schemaVariables(option, path, true));
  const key = path.split('.').at(-1) ?? path;
  if (
    schema instanceof z.ZodArray ||
    schema instanceof z.ZodRecord ||
    schema instanceof z.ZodUnknown
  )
    return [
      { path, label: `${key} JSON`, example: schemaExample(schema), format: 'json', optional },
    ];
  if (schema instanceof z.ZodEnum || schema instanceof z.ZodLiteral)
    return [{ path, label: key, example: schemaExample(schema), optional }];
  if (schema instanceof z.ZodString)
    return [
      {
        path,
        label: key === 'message' ? 'Message' : key,
        example:
          key === 'message'
            ? 'Library scan completed'
            : key === 'username'
              ? 'Alice'
              : key === 'levelName'
                ? 'INFO'
                : key === 'timestamp'
                  ? '2026-01-01 12:00:00'
                  : key.toLowerCase().endsWith('id')
                    ? 'example-id'
                    : `Example ${key}`,
        optional,
      },
    ];
  if (schema instanceof z.ZodNumber)
    return [
      {
        path,
        label: key,
        example: Math.min(
          schema.maxValue ?? Infinity,
          Math.max(schema.minValue ?? -Infinity, key === 'level' ? 2 : key === 'progress' ? 50 : 1),
        ),
        optional,
      },
    ];
  if (schema instanceof z.ZodBoolean) return [{ path, label: key, example: true, optional }];
  return [];
}
function socketEventDefinition(name: string): NotificationEventDefinition {
  const registered = Object.hasOwn(absEventRegistry, name)
    ? absEventRegistry[name as keyof typeof absEventRegistry]
    : undefined;
  const payloadVariables = registered ? schemaVariables(registered.schema) : [];
  if (name === 'log')
    payloadVariables.sort(
      (a, b) => Number(b.path === 'payload.message') - Number(a.path === 'payload.message'),
    );
  const variables: NotificationVariable[] = [
    ...common,
    { path: 'event.name', label: 'WebSocket event', example: name },
    { path: 'event.connectionKind', label: 'Socket kind', example: 'admin' },
    { path: 'event.socketUserId', label: 'Socket user ID', example: 'admin' },
    { path: 'event.validation', label: 'Payload validation', example: 'valid' },
    {
      path: 'payload',
      label: 'Payload JSON value',
      example: registered ? schemaExample(registered.schema) : {},
      format: 'json',
    },
    {
      path: 'payloadJson',
      label: 'Payload JSON text',
      example: JSON.stringify(registered ? schemaExample(registered.schema) : {}, null, 2),
    },
    ...new Map(
      payloadVariables
        .filter((variable) => variable.path !== 'payload')
        .map((variable) => [variable.path, variable]),
    ).values(),
  ];
  const hasLibrary =
    payloadVariables.some((variable) =>
      [
        'payload.libraryId',
        'payload.data.libraryId',
        'payload.session.libraryId',
        'payload.libraryItem.libraryId',
      ].includes(variable.path),
    ) || ['library_added', 'library_updated', 'library_removed'].includes(name);
  const hasUser =
    [
      'user_added',
      'user_updated',
      'user_removed',
      'user_online',
      'user_offline',
      'user_stream_update',
      'user_session_closed',
    ].includes(name) ||
    payloadVariables.some((variable) =>
      ['payload.userId', 'payload.data.userId'].includes(variable.path),
    );
  if (hasLibrary)
    variables.push({ path: 'library.id', label: 'Library ID', example: 'library', optional: true });
  if (hasUser)
    variables.push({ path: 'user.id', label: 'User ID', example: 'user', optional: true });
  return {
    eventType: `abs.socket.${name}`,
    label: name,
    filters: [
      ...(hasLibrary ? ['libraryId'] : []),
      ...(hasUser ? ['userId'] : []),
      ...payloadVariables.filter((variable) => !variable.format).map((variable) => variable.path),
      'payloadJson',
      'event.connectionKind',
    ],
    variables,
  };
}
function completeDerivedEvent(event: NotificationEventDefinition): NotificationEventDefinition {
  const schema = domainEventSchema.options.find(
    (option) => option.shape.type.value === event.eventType,
  );
  const variables = [...(schema ? schemaVariables(schema, 'event') : []), ...event.variables];
  return {
    ...event,
    variables: [...new Map(variables.map((variable) => [variable.path, variable])).values()],
  };
}

export const notificationEventDefinitions: readonly NotificationEventDefinition[] = [
  ...derivedNotificationEvents
    .filter((event) => event.eventType !== 'abs.library.item.added')
    .map(completeDerivedEvent),
  ...Object.keys(absEventRegistry)
    .filter((name) => !absCompatibilityEventNames.includes(name))
    .sort()
    .map(socketEventDefinition),
];
export function notificationEvent(eventType: string): NotificationEventDefinition | undefined {
  return (
    notificationEventDefinitions.find((event) => event.eventType === eventType) ??
    derivedNotificationEvents
      .filter((event) => event.eventType === eventType)
      .map(completeDerivedEvent)[0] ??
    (eventType.startsWith('abs.socket.')
      ? socketEventDefinition(eventType.slice('abs.socket.'.length))
      : undefined)
  );
}
export function setNotificationValue(
  context: Record<string, unknown>,
  path: string,
  value: unknown,
): Record<string, unknown> {
  const [key, ...rest] = path.split('.');
  if (!key) return context;
  const nested = context[key];
  return {
    ...context,
    [key]: rest.length
      ? setNotificationValue(
          nested && typeof nested === 'object' && !Array.isArray(nested)
            ? (nested as Record<string, unknown>)
            : {},
          rest.join('.'),
          value,
        )
      : value,
  };
}
export function notificationSampleContext(eventType: string): Record<string, unknown> {
  return (notificationEvent(eventType)?.variables ?? []).reduce(
    (context, variable) =>
      setNotificationValue(
        context,
        variable.path,
        variable.path === 'event.type' ? eventType : variable.example,
      ),
    {},
  );
}
export function notificationContext(
  eventType: string,
  context: Record<string, unknown>,
): Record<string, unknown> {
  const variables = notificationEvent(eventType)?.variables ?? [];
  return variables.reduce((result, variable) => {
    if (eventType.startsWith('abs.socket.') && variable.path.startsWith('payload.')) return result;
    if (eventType.startsWith('abs.socket.') && variable.path === 'payloadJson')
      return setNotificationValue(
        result,
        'payloadJson',
        JSON.stringify(context.payload ?? null, null, 2),
      );
    const value = variable.path
      .split('.')
      .reduce<unknown>(
        (current, key) =>
          current && typeof current === 'object' && key in current
            ? Reflect.get(current, key)
            : null,
        context,
      );
    return setNotificationValue(
      result,
      variable.path,
      variable.path === 'event.type' ? eventType : value,
    );
  }, {});
}
