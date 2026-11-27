import { ScanSettingsEditor } from '../../components/ui/scan-settings.js';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { libraryResponseSchema, serverResponseSchema } from '@abs-toolbox/contracts/api';
import { api, responseError } from '../../lib/api.js';
import { Button } from '../../components/ui/button.js';
import { QueryStatus } from '../../components/ui/state.js';
import type { WatchEditorProps } from './types.js';

export function WatchEditor({ watcher, onClose }: WatchEditorProps) {
  const queryClient = useQueryClient();
  const [serverId, setServerId] = useState(watcher?.serverId ?? '');
  const [libraryId, setLibraryId] = useState(watcher?.libraryId ?? '');
  const [scanMode, setScanMode] = useState<'manual' | 'on-boot' | 'on-reconnect' | 'interval'>(
    watcher?.scanMode ?? 'manual',
  );
  const [scanIntervalMinutes, setScanIntervalMinutes] = useState(
    watcher?.scanIntervalMinutes ?? 60,
  );
  const [enabled, setEnabled] = useState(watcher?.enabled ?? false);
  const [transferUserData, setTransferUserData] = useState(watcher?.transferUserData ?? false);
  const servers = useQuery({
    queryKey: ['servers'],
    queryFn: async () => z.array(serverResponseSchema).parse((await api.servers()).body),
  });
  const libraries = useQuery({
    queryKey: ['libraries', serverId],
    enabled: !!serverId,
    queryFn: async () =>
      z
        .array(libraryResponseSchema)
        .parse((await api.serverLibraries({ params: { id: serverId } })).body),
  });
  const save = useMutation({
    mutationFn: async () => {
      const result = watcher
        ? await api.updateLibraryWatch({
            params: { id: watcher.id },
            body: { enabled, transferUserData, scanIntervalMinutes, scanMode },
          })
        : await api.createLibraryWatch({
            body: { serverId, libraryId, enabled, transferUserData, scanIntervalMinutes, scanMode },
          });
      if (result.status !== 200 && result.status !== 201) {
        throw new Error(responseError(result.body));
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['library-watches'] });
      onClose();
    },
  });

  return (
    <form
      className="panel space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!save.isPending) save.mutate();
      }}
    >
      <h2>{watcher ? 'Edit library watcher' : 'Create library watcher'}</h2>
      {!watcher && (
        <>
          <label className="field">
            Server
            <select
              className="select"
              required
              value={serverId}
              onChange={(event) => {
                setServerId(event.target.value);
                setLibraryId('');
              }}
            >
              <option value="">Choose a server</option>
              {servers.data?.map((server) => (
                <option key={server.id} value={server.id}>
                  {server.name}
                </option>
              ))}
            </select>
          </label>
          <QueryStatus query={servers} label="servers" />
          <label className="field">
            Source library
            <select
              className="select"
              required
              disabled={!serverId || libraries.isPending || libraries.isError}
              value={libraryId}
              onChange={(event) => setLibraryId(event.target.value)}
            >
              <option value="">Choose a source library</option>
              {libraries.data?.map((library) => (
                <option key={library.id} value={library.id}>
                  {library.name}
                </option>
              ))}
            </select>
          </label>
          {serverId && <QueryStatus query={libraries} label="libraries" />}
        </>
      )}
      <p className="text-sm text-zinc-400">
        Enabled watchers update shared local library state from WebSocket events and check matching
        books there. Missing details are fetched for individual books. Recovery scans list library
        items to repair missed events. In manual mode, books are known only after an event or a
        previous scan; choose Scan now to establish a complete baseline.
      </p>
      <ScanSettingsEditor
        mode={scanMode}
        interval={scanIntervalMinutes}
        disabled={save.isPending}
        onModeChange={setScanMode}
        onIntervalChange={setScanIntervalMinutes}
      />
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        Enable watcher
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={transferUserData}
          onChange={(event) => setTransferUserData(event.target.checked)}
        />
        Transfer playback sessions and progress
      </label>
      {transferUserData && (
        <p className="text-sm text-zinc-400">
          Uses existing keys for users enabled under Servers → User capture. Other users are
          skipped. Session originals are archived, then removed from ABS only after their copies are
          verified. Existing progress on the new book is preserved.
        </p>
      )}
      {save.isError && <p role="alert">{save.error.message}</p>}
      <div className="flex gap-2">
        <Button
          className="button-primary"
          disabled={
            save.isPending ||
            !serverId ||
            !libraryId ||
            !Number.isInteger(scanIntervalMinutes) ||
            scanIntervalMinutes < 1 ||
            scanIntervalMinutes > 10080
          }
        >
          {save.isPending ? 'Saving…' : watcher ? 'Save changes' : 'Create library watcher'}
        </Button>
        <Button
          type="button"
          className="button-secondary"
          disabled={save.isPending}
          onClick={onClose}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
