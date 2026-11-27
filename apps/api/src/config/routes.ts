import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { DatabaseHandle } from '@abs-toolbox/database';
import { managedEntries } from './declarative.js';
import { configurationResources, exportConfiguration } from './export.js';
import { resourceKinds, type ResourceKind, type DeclarativeConfig } from './declarative-schema.js';

const paths: Record<string, string> = {
  '/api/servers/:id': 'servers',
  '/api/servers/:id/user-capture': 'servers',
  '/api/conversions/profiles/:id': 'conversionProfiles',
  '/api/conversions/input-profiles/:id': 'conversionInputProfiles',
  '/api/conversions/policies/:id': 'conversionPolicies',
  '/api/conversions/rules/:id': 'conversionRules',
  '/api/conversions/rules/:id/move': 'conversionRules',
  '/api/smart-lists/:id': 'smartLists',
  '/api/notifications/channels/:id': 'notificationChannels',
  '/api/notifications/templates/:id': 'notificationTemplates',
  '/api/notifications/rules/:id': 'notificationRules',
  '/api/notifications/automations/:id': 'notificationRules',
  '/api/library-watches/:id': 'libraryWatches',
  '/api/proxy/rss/feeds/:id': 'rssFeeds',
  '/api/conversions/scan-settings': 'conversionScan',
  '/api/proxy/rss': 'rssProxy',
  '/api/proxy/metrics': 'absMetrics',
};

export function registerConfigurationRoutes(
  app: FastifyInstance,
  database: DatabaseHandle,
  config: DeclarativeConfig | null,
  masterKey?: string,
) {
  const managed = managedEntries(config);
  const locked = (kind: string, id: unknown) =>
    managed.some((entry) => entry.kind === kind && entry.id === id);
  app.addHook('preHandler', async (request, reply) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
    const path = request.routeOptions.url ?? '';
    const params = z.object({ id: z.string().optional() }).safeParse(request.params).data;
    const body = z
      .object({ policyId: z.string().optional(), ruleId: z.string().optional() })
      .safeParse(request.body).data;
    const kind = paths[path];
    let blocked = kind && locked(kind, params?.id ?? 'settings');
    if (path === '/api/conversions/rules/:id/move' && params?.id) {
      const rule = await database.db
        .selectFrom('conversion_rules')
        .select('policy_id')
        .where('id', '=', params.id)
        .executeTakeFirst();
      if (rule) {
        const siblings = await database.db
          .selectFrom('conversion_rules')
          .select('id')
          .where('policy_id', '=', rule.policy_id)
          .execute();
        blocked ||= siblings.some((entry) => locked('conversionRules', entry.id));
        blocked ||= locked('conversionPolicies', rule.policy_id);
      }
    }
    if (['/api/conversions/rules', '/api/conversions/rules/batch'].includes(path))
      blocked ||= locked('conversionPolicies', body?.policyId);
    if (path === '/api/conversions/rules/:id' && params?.id) {
      const rule = await database.db
        .selectFrom('conversion_rules')
        .select('policy_id')
        .where('id', '=', params.id)
        .executeTakeFirst();
      blocked ||= rule && locked('conversionPolicies', rule.policy_id);
    }
    if (request.method === 'DELETE' && path === '/api/conversions/policies/:id' && params?.id) {
      const rules = await database.db
        .selectFrom('conversion_rules')
        .select('id')
        .where('policy_id', '=', params.id)
        .execute();
      blocked ||= rules.some((rule) => locked('conversionRules', rule.id));
    }
    if (path === '/api/notifications/actions')
      blocked ||= locked('notificationRules', body?.ruleId);
    if (
      ['/api/notifications/rules/:id', '/api/notifications/automations/:id'].includes(path) &&
      params?.id
    ) {
      const actions = await database.db
        .selectFrom('automation_actions')
        .select('id')
        .where('rule_id', '=', params.id)
        .execute();
      blocked ||= actions.some((action) => locked('notificationActions', action.id));
    }
    if (blocked)
      return reply.code(409).send({
        error: 'Managed by YAML configuration. Edit the configuration file and restart Toolbox.',
      });
  });

  app.get('/api/configuration', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const resources = await configurationResources(database, masterKey, config);
    const effectiveManaged = [
      ...managed,
      ...resources.conversionRules
        .filter((rule) => locked('conversionPolicies', rule.policyId))
        .map((rule) => ({ kind: 'conversionRules', id: rule.id })),
      ...resources.notificationActions
        .filter((action) => locked('notificationRules', action.ruleId))
        .map((action) => ({ kind: 'notificationActions', id: action.id })),
    ];
    return {
      configured: config !== null,
      managed: effectiveManaged,
      resources: resourceKinds.flatMap((kind) =>
        resources[kind].map((entry) => ({
          kind,
          id: entry.id,
          name: typeof entry.name === 'string' ? entry.name : entry.id,
        })),
      ),
    };
  });
  app.get('/api/configuration/export', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const query = z
      .object({
        kind: z.enum(resourceKinds as [ResourceKind, ...ResourceKind[]]).optional(),
        id: z.string().min(1).optional(),
      })
      .strict()
      .refine((value) => Boolean(value.kind) === Boolean(value.id))
      .safeParse(request.query);
    if (!query.success)
      return reply.code(400).send({ error: 'Provide both kind and id, or neither' });
    try {
      const yaml = await exportConfiguration(
        database,
        masterKey,
        query.data.kind,
        query.data.id,
        config,
      );
      return reply
        .type('application/yaml; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="toolbox-config.yaml"')
        .send(yaml);
    } catch {
      return reply.code(404).send({ error: 'Configuration entry unavailable' });
    }
  });
}
