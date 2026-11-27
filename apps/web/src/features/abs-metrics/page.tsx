import { useConfiguration } from '../../lib/configuration.js';
import { Statistics } from './statistics.js';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  absMetricsDataSchema,
  absMetricsStateSchema,
  serverResponseSchema,
} from '@abs-toolbox/contracts/api';
import { api, responseError } from '../../lib/api.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { QueryStatus } from '../../components/ui/state.js';
import { ScanSettingsEditor } from '../../components/ui/scan-settings.js';

export function AbsMetricsPage() {
  const { isManaged } = useConfiguration();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<'on-boot' | 'on-reconnect' | 'interval'>('on-reconnect');
  const [interval, setInterval] = useState(60);
  const [token, setToken] = useState('');
  const [message, setMessage] = useState('');
  const state = useQuery({
    queryKey: ['abs-metrics'],
    queryFn: async () => {
      const result = await api.absMetricsState();
      if (result.status !== 200) {
        throw new Error(responseError(result.body));
      }
      return absMetricsStateSchema.parse(result.body);
    },
    refetchInterval: 5000,
  });
  const servers = useQuery({
    queryKey: ['servers'],
    queryFn: async () => z.array(serverResponseSchema).parse((await api.servers()).body),
  });
  const statistics = useQuery({
    queryKey: ['abs-metrics-data'],
    gcTime: 0,
    enabled: state.data?.enabled === true,
    queryFn: async () => {
      const result = await api.absMetricsData({ query: {}, cache: 'no-store' });
      if (result.status !== 200) {
        throw new Error(responseError(result.body));
      }
      return absMetricsDataSchema.parse(result.body);
    },
    refetchInterval: 5000,
  });
  const save = useMutation({
    mutationFn: async () => {
      const result = await api.saveAbsMetricsSettings({
        body: {
          enabled,
          scanMode: mode,
          scanIntervalMinutes: interval,
          ...(token ? { scrapeToken: token } : {}),
        },
      });
      if (result.status !== 200) {
        throw new Error(responseError(result.body));
      }
      return absMetricsStateSchema.parse(result.body);
    },
    onSuccess: async (saved) => {
      setEditing(false);
      setToken('');
      setMessage('ABS metrics settings saved.');
      await client.cancelQueries({ queryKey: ['abs-metrics'] });
      client.setQueryData(['abs-metrics'], saved);
      if (!saved.enabled) {
        client.removeQueries({ queryKey: ['abs-metrics-data'] });
      } else {
        await client.invalidateQueries({ queryKey: ['abs-metrics-data'] });
      }
    },
  });
  const sync = useMutation({
    mutationFn: async () => {
      const result = await api.syncAbsMetrics({});
      if (result.status !== 202) {
        throw new Error(responseError(result.body));
      }
      return result.body.queued;
    },
    onSuccess: async (queued) => {
      setMessage(
        queued
          ? 'Metrics refresh queued. Disconnected servers refresh when connected.'
          : 'Enable ABS metrics to refresh.',
      );
      await Promise.all([
        client.invalidateQueries({ queryKey: ['abs-metrics'] }),
        client.invalidateQueries({ queryKey: ['abs-metrics-data'] }),
      ]);
    },
  });
  function cancel() {
    setEditing(false);
    setToken('');
    save.reset();
  }

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1>ABS Metrics</h1>
        {isManaged('absMetrics', 'settings') && (
          <span className="text-xs text-amber-300">Managed by YAML</span>
        )}
        {state.data && !editing && (
          <div className="flex gap-2">
            <Button
              className="button-secondary"
              disabled={!state.data.enabled || sync.isPending}
              onClick={() => sync.mutate()}
            >
              Sync now
            </Button>
            <Button
              className="button-secondary"
              disabled={isManaged('absMetrics', 'settings')}
              onClick={() => {
                setEnabled(state.data.enabled);
                setMode(state.data.scanMode);
                setInterval(state.data.scanIntervalMinutes);
                setToken('');
                setMessage('');
                setEditing(true);
                save.reset();
              }}
            >
              Edit
            </Button>
          </div>
        )}
      </header>
      <QueryStatus query={state} label="ABS metrics settings" />
      <QueryStatus query={servers} label="servers" />
      {state.data?.enabled && <QueryStatus query={statistics} label="ABS statistics" />}
      {(save.error || sync.error) && (
        <p role="alert">{save.error?.message ?? sync.error?.message}</p>
      )}
      {message && <p role="status">{message}</p>}
      {state.data && (
        <>
          <div className="panel space-y-2">
            <p>
              Enabling collects ABS statistics, user progress and listening history through REST.
              WebSocket events refresh these snapshots. Export requests only read the snapshots;
              they do not fetch ABS library items.
            </p>
            <p>{state.data.enabled ? 'Enabled' : 'Disabled'}</p>
            <p>
              Scrape endpoint:{' '}
              <code className="break-all">{window.location.origin}/proxy/metrics/export</code>
            </p>
          </div>
          {editing && (
            <form
              className="panel space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!save.isPending) {
                  save.mutate();
                }
              }}
            >
              <h2>Edit ABS metrics</h2>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={save.isPending}
                  onChange={(event) => setEnabled(event.target.checked)}
                />
                Enable ABS metrics export
              </label>
              <ScanSettingsEditor
                allowManual={false}
                mode={mode}
                interval={interval}
                disabled={save.isPending}
                onModeChange={(next) => {
                  if (next !== 'manual') setMode(next);
                }}
                onIntervalChange={setInterval}
              />
              <label className="field">
                {state.data.tokenConfigured ? 'Replace scrape token (optional)' : 'Scrape token'}
                <Input
                  type="password"
                  autoComplete="new-password"
                  minLength={16}
                  maxLength={256}
                  required={enabled && !state.data.tokenConfigured}
                  value={token}
                  disabled={save.isPending}
                  onChange={(event) => setToken(event.target.value)}
                />
              </label>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  className="button-secondary"
                  disabled={save.isPending}
                  onClick={cancel}
                >
                  Cancel
                </Button>
                <Button type="submit" className="button-primary" disabled={save.isPending}>
                  {save.isPending ? 'Saving…' : 'Save settings'}
                </Button>
              </div>
            </form>
          )}
          {state.data.servers.length === 0 && <p className="panel">No ABS servers configured.</p>}
          {state.data.servers.map((server) => (
            <article className="panel space-y-2" key={server.serverId}>
              <h2>
                {servers.data?.find((entry) => entry.id === server.serverId)?.name ??
                  'Loading server…'}
              </h2>
              <p>
                {server.pending
                  ? 'Sync pending'
                  : server.lastSync
                    ? `Last synced: ${new Date(server.lastSync).toLocaleString()}`
                    : server.error
                      ? 'No complete snapshot collected yet'
                      : 'Waiting for the first statistics sync'}
              </p>
              {server.error && <p role="alert">{server.error}</p>}
              {state.data.enabled &&
                statistics.data?.enabled &&
                statistics.data.servers
                  .filter((entry) => entry.serverId === server.serverId)
                  .map((entry) => <Statistics key={entry.serverId} server={entry} />)}
            </article>
          ))}
        </>
      )}
    </section>
  );
}
