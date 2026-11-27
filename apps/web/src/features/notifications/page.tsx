import {
  LoadingState,
  ErrorState,
  StatusMessage,
  QueryStatus,
  StatusBadge,
} from '../../components/ui/state.js';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../components/ui/tabs.js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '../../lib/api.js';
import {
  notificationChannelSchema,
  notificationTemplateSchema,
  notificationRuleSchema,
  notificationDeliverySchema,
  serverResponseSchema,
} from '@abs-toolbox/contracts/api';
import { ChannelEditor } from './channel-editor.js';
import { TemplateEditor } from './template-editor.js';
import { RuleEditor } from './rule-editor.js';

export function NotificationsPage() {
  const client = useQueryClient();

  const channels = useQuery({
    queryKey: ['notification-channels'],
    queryFn: async () =>
      z.array(notificationChannelSchema).parse((await api.notificationChannels()).body),
  });
  const templates = useQuery({
    queryKey: ['notification-templates'],
    queryFn: async () =>
      z.array(notificationTemplateSchema).parse((await api.notificationTemplates()).body),
  });
  const rules = useQuery({
    queryKey: ['notification-rules'],
    queryFn: async () =>
      z.array(notificationRuleSchema).parse((await api.notificationRules()).body),
  });
  const deliveries = useQuery({
    queryKey: ['notification-deliveries'],
    queryFn: async () =>
      z.array(notificationDeliverySchema).parse((await api.notificationDeliveries()).body),
  });
  const servers = useQuery({
    queryKey: ['servers'],
    queryFn: async () => z.array(serverResponseSchema).parse((await api.servers()).body),
  });

  const settings = [channels, templates, rules, servers];
  const loading = settings.some((query) => query.isPending);
  const failed = settings.some((query) => query.isError && query.data === undefined);
  const refresh = () => {
    for (const query of settings) void query.refetch();
  };

  return (
    <section className="space-y-6">
      <header>
        <h1>Notifications</h1>
      </header>

      <Tabs defaultValue="rules" className="space-y-5">
        <div className="overflow-x-auto pb-1">
          <TabsList aria-label="Notification sections">
            <TabsTrigger value="rules">Rules</TabsTrigger>
            <TabsTrigger value="channels">Channels</TabsTrigger>
            <TabsTrigger value="templates">Templates</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
        </div>
        {!loading && !failed && settings.some((query) => query.isFetching) && (
          <StatusMessage>Refreshing notification settings…</StatusMessage>
        )}
        {!failed && settings.some((query) => query.isError && query.data !== undefined) && (
          <ErrorState
            message="Could not refresh notification settings. Showing the last loaded data."
            onRetry={refresh}
          />
        )}
        {loading ? (
          <LoadingState label="Loading notification settings…" />
        ) : failed ? (
          <ErrorState message="Could not load notification settings." onRetry={refresh} />
        ) : (
          <>
            <TabsContent value="channels">
              <ChannelEditor
                channels={channels.data ?? []}
                onSaved={() =>
                  void client.invalidateQueries({ queryKey: ['notification-channels'] })
                }
              />
            </TabsContent>
            <TabsContent value="templates" className="max-w-4xl">
              <TemplateEditor
                templates={templates.data ?? []}
                onSaved={() =>
                  void client.invalidateQueries({ queryKey: ['notification-templates'] })
                }
              />
            </TabsContent>

            <TabsContent value="rules">
              <RuleEditor
                rules={rules.data ?? []}
                channels={channels.data ?? []}
                templates={templates.data ?? []}
                servers={servers.data ?? []}
                onSaved={() => void client.invalidateQueries({ queryKey: ['notification-rules'] })}
              />
            </TabsContent>
            <TabsContent value="history">
              <section className="panel">
                <h2>Delivery history</h2>
                <QueryStatus query={deliveries} label="deliveries" />
                {deliveries.data?.length ? (
                  deliveries.data.map((delivery) => (
                    <div className="row" key={delivery.id}>
                      <span className="text-sm">
                        {channels.data?.find((channel) => channel.id === delivery.channelId)
                          ?.name ?? 'Channel'}{' '}
                        · {new Date(delivery.createdAt).toLocaleString()}
                      </span>
                      <StatusBadge status={delivery.status} />
                    </div>
                  ))
                ) : deliveries.isSuccess ? (
                  <p className="text-sm text-zinc-400">No notifications delivered yet.</p>
                ) : null}
              </section>
            </TabsContent>
          </>
        )}
      </Tabs>
    </section>
  );
}
