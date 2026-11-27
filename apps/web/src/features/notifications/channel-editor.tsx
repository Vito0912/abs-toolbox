import { ConfigActions, useConfiguration } from '../../lib/configuration.js';
import { DeleteAction } from '../converter/delete-action.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, responseError } from '../../lib/api.js';
import { z } from 'zod';
import type { ChannelEditorProps } from './types.js';

export function ChannelEditor({ channels, onSaved }: ChannelEditorProps) {
  const { isManaged } = useConfiguration();
  const [provider, setProvider] = useState<'ntfy' | 'discord'>('ntfy');
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://ntfy.sh');
  const [topic, setTopic] = useState('');
  const [token, setToken] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [secretConfigured, setSecretConfigured] = useState(false);
  const [removeSecret, setRemoveSecret] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const test = useMutation({
    mutationFn: async (id: string) => {
      const result = await api.testNotificationChannel({ params: { id } });
      if (result.status !== 200) {
        const parsed = z.object({ error: z.string() }).safeParse(result.body);
        throw new Error(parsed.success ? parsed.data.error : 'Channel test failed');
      }
      return result.body;
    },
  });

  const save = useMutation({
    mutationFn: async () => {
      if (editingId) {
        return api.updateNotificationChannel({
          params: { id: editingId },
          body:
            provider === 'ntfy'
              ? { provider, name, baseUrl, topic, ...(token ? { token } : {}), removeSecret }
              : { provider, name, ...(webhookUrl ? { webhookUrl } : {}) },
        });
      }

      return api.createNotificationChannel({
        body:
          provider === 'ntfy'
            ? { provider, name, baseUrl, topic, ...(token ? { token } : {}) }
            : { provider, name, webhookUrl },
      });
    },
    onSuccess: (result) => {
      if (result.status !== 200 && result.status !== 201) {
        return;
      }
      resetForm();
      onSaved();
    },
  });

  function resetForm() {
    setEditingId(null);
    setProvider('ntfy');
    setSecretConfigured(false);
    setRemoveSecret(false);
    setName('');
    setBaseUrl('https://ntfy.sh');
    setTopic('');
    setToken('');
    setWebhookUrl('');
    setShowCreateForm(false);
    save.reset();
  }

  function editChannel(channel: ChannelEditorProps['channels'][number]) {
    save.reset();
    setShowCreateForm(false);
    setEditingId(channel.id);
    setProvider(channel.provider);
    setName(channel.name);
    setBaseUrl(channel.baseUrl ?? 'https://ntfy.sh');
    setTopic(channel.topic ?? '');
    setSecretConfigured(channel.secretConfigured);
    setRemoveSecret(false);
    setToken('');
    setWebhookUrl('');
  }

  return (
    <section className="panel space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="mb-0">Channels</h2>
        {!editingId && !showCreateForm && (
          <Button
            className="button-primary"
            onClick={() => {
              resetForm();
              setShowCreateForm(true);
            }}
          >
            Create channel
          </Button>
        )}
      </div>

      {channels.map((channel) => (
        <div className="rounded-lg border border-zinc-800 px-4 py-3" key={channel.id}>
          <div className="font-medium">{channel.name}</div>
          <ConfigActions kind="notificationChannels" id={channel.id} />
          <div className="mt-1 text-sm text-zinc-400">
            {channel.provider === 'ntfy' ? `ntfy · ${channel.topic}` : 'Discord webhook'} ·{' '}
            {channel.secretConfigured ? 'Secret configured' : 'No secret'}
          </div>
          <div className="mt-3 flex gap-2">
            <Button
              className="button-secondary"
              disabled={isManaged('notificationChannels', channel.id)}
              onClick={() => editChannel(channel)}
            >
              Edit
            </Button>
            <DeleteAction
              disabled={isManaged('notificationChannels', channel.id)}
              name={channel.name}
              description="This deletes the channel, its saved secret and delivery history. Channels used by rules must be removed from those rules first."
              onDelete={() => api.deleteNotificationChannel({ params: { id: channel.id } })}
              onDeleted={() => {
                if (editingId === channel.id) {
                  setEditingId(null);
                  setShowCreateForm(false);
                }
                onSaved();
              }}
            />
            <Button
              className="button-secondary"
              disabled={test.isPending}
              onClick={() => {
                setTestingId(channel.id);
                test.mutate(channel.id);
              }}
            >
              {test.isPending && testingId === channel.id ? 'Sending…' : 'Send test'}
            </Button>
          </div>
          {testingId === channel.id && test.isSuccess && (
            <p className="mt-2 text-sm text-emerald-400">Test delivered.</p>
          )}
          {testingId === channel.id && test.isError && (
            <p className="mt-2 text-sm text-rose-400">{test.error.message}</p>
          )}
        </div>
      ))}

      {(editingId || showCreateForm) && (
        <div className="space-y-4 border-t border-zinc-800 pt-5">
          <h3 className="font-medium">{editingId ? 'Edit channel' : 'Create channel'}</h3>
          <label className="field">
            Provider
            <select
              className="select"
              value={provider}
              disabled={editingId !== null}
              onChange={(event) => setProvider(event.target.value as 'ntfy' | 'discord')}
            >
              <option value="ntfy">ntfy</option>
              <option value="discord">Discord webhook</option>
            </select>
          </label>
          <label className="field">
            Name
            <input
              placeholder="Family notifications"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>

          {provider === 'ntfy' ? (
            <>
              <label className="field">
                ntfy server URL
                <input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
              </label>
              <label className="field">
                Topic
                <input value={topic} onChange={(event) => setTopic(event.target.value)} />
              </label>
              <label className="field">
                {editingId && secretConfigured
                  ? 'Replace access token (optional)'
                  : 'Access token (optional)'}
                <input
                  type="password"
                  value={token}
                  onChange={(event) => {
                    setToken(event.target.value);
                    if (event.target.value) {
                      setRemoveSecret(false);
                    }
                  }}
                />
              </label>
              {editingId && secretConfigured && (
                <label className="flex items-center gap-2 text-sm text-zinc-300">
                  <input
                    type="checkbox"
                    checked={removeSecret}
                    disabled={!!token}
                    onChange={(event) => setRemoveSecret(event.target.checked)}
                  />
                  Remove stored access token
                </label>
              )}
            </>
          ) : (
            <label className="field">
              {editingId && secretConfigured
                ? 'Replace Discord webhook URL (optional)'
                : 'Discord webhook URL'}
              <input
                type="password"
                value={webhookUrl}
                onChange={(event) => setWebhookUrl(event.target.value)}
              />
            </label>
          )}

          <div className="flex gap-2">
            <Button
              className="button-primary"
              disabled={
                !name.trim() ||
                save.isPending ||
                (provider === 'ntfy' ? !topic.trim() : !webhookUrl.trim() && !secretConfigured)
              }
              onClick={() => save.mutate()}
            >
              {save.isPending ? 'Saving…' : editingId ? 'Save changes' : 'Create channel'}
            </Button>
            <Button className="button-secondary" disabled={save.isPending} onClick={resetForm}>
              Cancel
            </Button>
          </div>
          {(save.data?.status === 422 || save.data?.status === 404) && (
            <p className="text-sm text-red-400">{responseError(save.data.body)}</p>
          )}
          {save.error && <p className="text-sm text-red-400">{save.error.message}</p>}
        </div>
      )}
    </section>
  );
}
