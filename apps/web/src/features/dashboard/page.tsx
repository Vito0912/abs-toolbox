import { QueryStatus, StatusBadge } from '../../components/ui/state.js';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import {
  conversionRunSchema,
  jobResponseSchema,
  notificationDeliverySchema,
  smartListResponseSchema,
  systemStatusResponseSchema,
} from '@abs-toolbox/contracts/api';
import { api } from '../../lib/api.js';
import { useRealtime } from '../../realtime/provider.js';
import type { StatProps } from './types.js';

export function DashboardPage() {
  const { subscribe } = useRealtime();

  useEffect(() => subscribe('system'), [subscribe]);

  const status = useQuery({
    queryKey: ['system'],
    queryFn: async () => systemStatusResponseSchema.parse((await api.systemStatus()).body),
  });
  const jobs = useQuery({
    queryKey: ['jobs'],
    queryFn: async () => z.array(jobResponseSchema).parse((await api.jobs()).body),
  });
  const conversions = useQuery({
    queryKey: ['conversion-runs'],
    queryFn: async () => z.array(conversionRunSchema).parse((await api.conversionRuns()).body),
  });
  const smartLists = useQuery({
    queryKey: ['smart-lists'],
    queryFn: async () => z.array(smartListResponseSchema).parse((await api.smartLists()).body),
  });
  const deliveries = useQuery({
    queryKey: ['notification-deliveries'],
    queryFn: async () =>
      z.array(notificationDeliverySchema).parse((await api.notificationDeliveries()).body),
  });

  const servers = status.data?.servers ?? [];
  const activeRuns =
    conversions.data?.filter((run) => ['encoding', 'embedding'].includes(run.status)) ?? [];
  const queuedJobs = jobs.data?.filter((job) => job.status === 'queued').length ?? 0;
  const healthyLists = smartLists.data?.filter((list) => list.status === 'up-to-date').length ?? 0;
  const failedDeliveries =
    deliveries.data?.filter((delivery) => delivery.status === 'failed').length ?? 0;
  const connectedUserSockets = servers.reduce(
    (sum, server) => sum + server.userSocketsConnected,
    0,
  );
  const configuredUserSockets = servers.reduce(
    (sum, server) => sum + server.userSocketsConfigured,
    0,
  );

  return (
    <section className="space-y-6">
      <header>
        <h1>Dashboard</h1>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Stat
          loading={status.isPending}
          error={status.isError && !status.data}
          label="ABS servers"
          value={`${servers.filter((server) => server.adminSocketConnected).length} / ${servers.length}`}
          detail="Admin sockets connected"
        />
        <Stat
          loading={status.isPending}
          error={status.isError && !status.data}
          label="User sockets"
          value={`${connectedUserSockets} / ${configuredUserSockets}`}
          detail="Private event capture"
        />
        <Stat
          loading={conversions.isPending}
          error={conversions.isError && !conversions.data}
          label="Conversions"
          value={String(activeRuns.length)}
          detail="Currently running"
        />
        <Stat
          loading={jobs.isPending}
          error={jobs.isError && !jobs.data}
          label="Jobs"
          value={String(queuedJobs)}
          detail="Queued"
        />
        <Stat
          loading={smartLists.isPending}
          error={smartLists.isError && !smartLists.data}
          label="Smart Collections"
          value={`${healthyLists} / ${smartLists.data?.length ?? 0}`}
          detail="Up to date"
        />
        <Stat
          loading={deliveries.isPending}
          error={deliveries.isError && !deliveries.data}
          label="Notifications"
          value={String(deliveries.data?.length ?? 0)}
          detail="Recent deliveries"
        />
        <Stat
          loading={deliveries.isPending}
          error={deliveries.isError && !deliveries.data}
          label="Delivery failures"
          value={String(failedDeliveries)}
          detail="Recent"
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="panel">
          <h2>ABS connections</h2>
          <QueryStatus query={status} label="connections" />
          {servers.length
            ? servers.map((server) => (
                <div className="row" key={server.id}>
                  <span>{server.name}</span>
                  <StatusBadge
                    status={
                      server.adminSocketConnected
                        ? server.reconciliationRequired
                          ? 'Reconciling'
                          : 'Connected'
                        : 'Disconnected'
                    }
                  />
                </div>
              ))
            : status.isSuccess && (
                <p className="text-sm text-zinc-400">Add an ABS server to get started.</p>
              )}
        </section>

        <section className="panel">
          <h2>Recent work</h2>
          <QueryStatus query={jobs} label="recent work" />
          {jobs.data?.length ? (
            jobs.data.slice(0, 8).map((job) => (
              <div className="row" key={job.id}>
                <span className="text-sm">{job.kind.replaceAll('.', ' ')}</span>
                <StatusBadge status={job.status} />
              </div>
            ))
          ) : jobs.isSuccess ? (
            <p className="text-sm text-zinc-400">No jobs yet.</p>
          ) : null}
        </section>
      </div>
    </section>
  );
}

function Stat({ label, value, detail, loading = false, error = false }: StatProps) {
  return (
    <div className="panel">
      <div className="text-sm text-zinc-400">{label}</div>
      <div className="my-2 text-3xl font-semibold">
        {loading ? (
          <span
            role="status"
            aria-label={`Loading ${label}`}
            className="block h-9 w-20 rounded bg-zinc-900"
          />
        ) : error ? (
          <span className="text-base text-red-400">Unavailable</span>
        ) : (
          value
        )}
      </div>
      <div className="text-xs text-zinc-500">{detail}</div>
    </div>
  );
}
