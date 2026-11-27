import { QueryStatus, StatusMessage } from '../../components/ui/state.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '../../lib/api.js';
import { absUserSchema, userCaptureResponseSchema } from '@abs-toolbox/contracts/api';
import type { UserCaptureDraft, UserCaptureProps } from './types.js';

export function UserCapture({ server }: UserCaptureProps) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<UserCaptureDraft | null>(null);
  const [revokeManagedTokens, setRevokeManagedTokens] = useState(true);

  const settings = useQuery({
    queryKey: ['user-capture', server.id],
    refetchInterval: 5000,
    queryFn: async () =>
      userCaptureResponseSchema.parse(
        (await api.getUserCapture({ params: { id: server.id } })).body,
      ),
  });

  const users = useQuery({
    queryKey: ['server-users', server.id],
    refetchInterval: 5000,
    queryFn: async () =>
      z.array(absUserSchema).parse((await api.serverUsers({ params: { id: server.id } })).body),
  });

  const mode = draft?.mode ?? settings.data?.mode ?? 'disabled';
  const selectedUserIds = draft?.selectedUserIds ?? settings.data?.selectedUserIds ?? [];

  const save = useMutation({
    mutationFn: async () =>
      api.userCapture({
        params: { id: server.id },
        body: { mode, selectedUserIds, revokeManagedTokens },
      }),
    onSuccess: async (result) => {
      if (result.status !== 200) {
        return;
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: ['user-capture', server.id] }),
        client.invalidateQueries({ queryKey: ['server-users', server.id] }),
      ]);
      setDraft(null);
    },
  });

  function toggleUser(userId: string) {
    save.reset();
    setDraft({
      mode,
      selectedUserIds: selectedUserIds.includes(userId)
        ? selectedUserIds.filter((entry) => entry !== userId)
        : [...selectedUserIds, userId],
    });
  }

  return (
    <section className="mt-5 rounded-lg border border-zinc-800 bg-zinc-950/50 p-5 space-y-4">
      <div>
        <h3 className="font-medium">Private user events</h3>
        <p className="mt-1 text-sm text-zinc-400">
          Each additional captured user gets one Toolbox-managed ABS API key and Socket.IO
          connection. The main token's owner uses the existing primary connection.
        </p>
      </div>

      <QueryStatus query={settings} label="capture settings" compact />
      <QueryStatus query={users} label="users" compact />
      <label className="field">
        Capture mode
        <select
          className="select"
          value={mode}
          disabled={!settings.data || save.isPending}
          onChange={(event) => {
            save.reset();
            setDraft({ mode: event.target.value as UserCaptureDraft['mode'], selectedUserIds });
          }}
        >
          <option value="disabled">Disabled</option>
          <option value="all">All users</option>
          <option value="selected">Selected users</option>
        </select>
      </label>

      {mode === 'selected' && (
        <div className="grid gap-2 sm:grid-cols-2">
          {users.data?.map((user) => (
            <label
              key={user.userId}
              className="flex items-center gap-3 rounded-lg border border-zinc-800 p-3 text-sm"
            >
              <input
                type="checkbox"
                checked={!user.usesPrimaryConnection && selectedUserIds.includes(user.userId)}
                disabled={save.isPending || user.usesPrimaryConnection}
                onChange={() => toggleUser(user.userId)}
              />
              <span>
                {user.username}
                {user.usesPrimaryConnection ? ' (primary connection)' : ''}
              </span>
              <span
                className={`ml-auto text-xs ${user.socketConnected ? 'text-emerald-400' : 'text-zinc-500'}`}
              >
                {user.socketConnected ? 'Connected' : 'Offline'}
              </span>
            </label>
          ))}
        </div>
      )}

      {mode === 'disabled' && (
        <label className="flex items-center gap-3 text-sm text-zinc-300">
          <input
            type="checkbox"
            checked={revokeManagedTokens}
            disabled={!settings.data || save.isPending}
            onChange={(event) => setRevokeManagedTokens(event.target.checked)}
          />
          Revoke API keys created by Toolbox
        </label>
      )}

      <div className="flex items-center gap-4">
        <Button
          className="button-primary"
          disabled={
            !settings.data ||
            (mode === 'selected' && !users.isSuccess) ||
            save.isPending ||
            (mode === 'selected' && selectedUserIds.length === 0)
          }
          onClick={() => save.mutate()}
        >
          {save.isPending ? 'Saving…' : 'Save capture settings'}
        </Button>
        {settings.data && (
          <span className="text-sm text-zinc-400">
            {settings.data.connected} user sockets connected
          </span>
        )}
      </div>
      {save.data?.status === 422 && <p className="text-sm text-red-400">{save.data.body.error}</p>}
      {save.isSuccess && save.data.status === 200 && (
        <StatusMessage tone="success">Capture settings saved.</StatusMessage>
      )}
      {save.error && <p className="text-sm text-red-400">{save.error.message}</p>}
    </section>
  );
}
