import { ConfigActions, useConfiguration } from '../../lib/configuration.js';
import { DeleteAction } from '../converter/delete-action.js';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  libraryWatchSchema,
  watchMoveSchema,
  serverResponseSchema,
} from '@abs-toolbox/contracts/api';
import { api, responseError } from '../../lib/api.js';
import { Button } from '../../components/ui/button.js';
import { QueryStatus } from '../../components/ui/state.js';
import { WatchEditor } from './editor.js';

function WatchHistory({ id }: { id: string }) {
  const history = useQuery({
    queryKey: ['library-watch-history', id],
    queryFn: async () =>
      z.array(watchMoveSchema).parse((await api.libraryWatchHistory({ params: { id } })).body),
    refetchInterval: 5000,
  });
  return (
    <div className="mt-4 space-y-3">
      <h3>Transfer history</h3>
      <QueryStatus query={history} label="transfer history" />
      {history.isSuccess && !history.data.length && <p>No moved books detected yet.</p>}
      {history.data?.map((move) => (
        <article key={move.id} className="border-t border-zinc-800 pt-3">
          <p>
            {move.title} · {move.status}
          </p>
          <p className="text-sm text-zinc-400">
            {move.sourceLibraryName} → {move.targetLibraryName}
          </p>
          <p className="text-sm text-zinc-400">
            {new Date(move.updatedAt).toLocaleString()} ·{' '}
            {move.users.reduce((count, user) => count + user.completedSessionIds.length, 0)}{' '}
            sessions transferred
          </p>
          {move.error && <p role="alert">{move.error}</p>}
          {move.users.map((user) => (
            <p key={user.userId} className="text-sm">
              {user.username}: {user.message ?? user.status}
            </p>
          ))}
          <details className="mt-2 text-sm">
            <summary>Recovery archive (JSON)</summary>
            <pre className="max-h-72 overflow-auto">{JSON.stringify(move, null, 2)}</pre>
          </details>
        </article>
      ))}
    </div>
  );
}

export function LibraryWatchPage() {
  const { isManaged } = useConfiguration();
  const queryClient = useQueryClient();
  const [deleted, setDeleted] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const watchers = useQuery({
    queryKey: ['library-watches'],
    queryFn: async () => z.array(libraryWatchSchema).parse((await api.libraryWatches()).body),
    refetchInterval: 5000,
  });
  const servers = useQuery({
    queryKey: ['servers'],
    queryFn: async () => z.array(serverResponseSchema).parse((await api.servers()).body),
  });
  const scan = useMutation({
    mutationFn: async (id: string) => {
      const result = await api.scanLibraryWatch({ params: { id } });
      if (result.status !== 202) {
        throw new Error(responseError(result.body));
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['library-watches'] }),
  });
  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1>Library Watching</h1>
        {!creating && !editing && (
          <Button className="button-primary" onClick={() => setCreating(true)}>
            Create library watcher
          </Button>
        )}
      </header>
      <QueryStatus query={watchers} label="library watchers" />
      {watchers.isSuccess && !watchers.data.length && (
        <div className="panel">No library watchers configured yet.</div>
      )}
      {creating && <WatchEditor onClose={() => setCreating(false)} />}
      {watchers.data?.map((watcher) => (
        <section className="panel" key={watcher.id}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2>{watcher.libraryName}</h2>
              <ConfigActions kind="libraryWatches" id={watcher.id} />
              <p>
                {servers.data?.find((server) => server.id === watcher.serverId)?.name ??
                  'Loading server…'}{' '}
                · {watcher.enabled ? watcher.status : 'Disabled'}
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                className="button-secondary"
                disabled={
                  scan.isPending ||
                  !watcher.enabled ||
                  watcher.status === 'scanning' ||
                  watcher.status === 'queued'
                }
                onClick={() => scan.mutate(watcher.id)}
              >
                Scan now
              </Button>
              <Button
                className="button-secondary"
                disabled={editing !== null || creating || isManaged('libraryWatches', watcher.id)}
                onClick={() => setEditing(watcher.id)}
              >
                Edit
              </Button>
              <DeleteAction
                disabled={isManaged('libraryWatches', watcher.id)}
                name={watcher.libraryName}
                description="Stops this watcher and its future transfers. Books, playback data and recovery history are kept."
                onDelete={() => api.deleteLibraryWatch({ params: { id: watcher.id } })}
                onDeleted={() => {
                  if (editing === watcher.id) setEditing(null);
                  if (history === watcher.id) setHistory(null);
                  setDeleted(true);
                  void queryClient.invalidateQueries({ queryKey: ['library-watches'] });
                }}
              />
              <Button
                className="button-secondary"
                onClick={() => setHistory(history === watcher.id ? null : watcher.id)}
              >
                {history === watcher.id ? 'Hide history' : 'History'}
              </Button>
            </div>
          </div>
          <p className="mt-2 text-sm text-zinc-400">
            Recovery scans:{' '}
            {watcher.scanMode === 'manual'
              ? 'Manual recovery scans only'
              : watcher.scanMode === 'interval'
                ? `Every ${watcher.scanIntervalMinutes} minutes`
                : watcher.scanMode === 'on-reconnect'
                  ? 'On WebSocket reconnect'
                  : 'On boot'}
          </p>
          {watcher.lastScanAt && (
            <p className="mt-2 text-sm text-zinc-400">
              Last scan: {new Date(watcher.lastScanAt).toLocaleString()}
            </p>
          )}
          {watcher.ambiguousCount > 0 && <p>{watcher.ambiguousCount} ambiguous matches skipped.</p>}
          {watcher.lastError && <p role="alert">{watcher.lastError}</p>}
          {!watcher.transferUserData && (
            <p className="text-sm text-zinc-400">Data transfer is disabled.</p>
          )}
          {editing === watcher.id && (
            <WatchEditor watcher={watcher} onClose={() => setEditing(null)} />
          )}
          {history === watcher.id && <WatchHistory id={watcher.id} />}
        </section>
      ))}
      {deleted && <p role="status">Library watcher deleted.</p>}
      {scan.isError && <p role="alert">{scan.error.message}</p>}
      {scan.isSuccess && <p role="status">Scan queued.</p>}
    </section>
  );
}
