import { ConfigActions, useConfiguration } from '../../lib/configuration.js';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  conversionProfileSchema,
  rssFeedEditSchema,
  rssProxyStateSchema,
} from '@abs-toolbox/contracts/api';
import { api, responseError } from '../../lib/api.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { QueryStatus } from '../../components/ui/state.js';
import { OutputProfileForm } from '../converter/output-profile-form.js';
import { RssFeedEditor } from './feed-editor.js';
import type { EditableRssFeed } from './types.js';

export function RssProxyPage() {
  const { isManaged } = useConfiguration();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<EditableRssFeed | null>(null);
  const [message, setMessage] = useState('');
  const state = useQuery({
    queryKey: ['rss-proxy'],
    queryFn: async () => rssProxyStateSchema.parse((await api.rssProxyState()).body),
  });
  const profiles = useQuery({
    queryKey: ['conversion-profiles'],
    queryFn: async () =>
      z.array(conversionProfileSchema).parse((await api.conversionProfiles()).body),
  });
  const refresh = () => client.invalidateQueries({ queryKey: ['rss-proxy'] });
  const loadEdit = useMutation({
    mutationFn: async (id: string) => {
      const result = await api.rssFeedDetails({ params: { id }, cache: 'no-store' });
      if (result.status !== 200) {
        throw new Error(responseError(result.body));
      }
      return rssFeedEditSchema.parse(result.body);
    },
    onSuccess: (feed) => {
      setEditing(feed);
      setMessage('');
    },
  });
  const editorOpen = creating || editing !== null || loadEdit.isPending;
  function closeEditor() {
    setCreating(false);
    setEditing(null);
    loadEdit.reset();
  }
  const enable = useMutation({
    mutationFn: async (enabled: boolean) => {
      const result = await api.setRssProxyEnabled({ body: { enabled } });
      if (result.status !== 200) {
        throw new Error(responseError(result.body));
      }
    },
    onSuccess: async () => {
      setMessage('RSS proxy setting saved.');
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const result = await api.deleteRssFeed({ params: { id } });
      if (result.status !== 204) {
        throw new Error(responseError(result.body));
      }
    },
    onSuccess: async () => {
      setMessage('RSS feed deleted. Its subscription URL is revoked.');
      await refresh();
    },
  });

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1>RSS Proxy</h1>
        {isManaged('rssProxy', 'settings') && (
          <span className="text-xs text-amber-300">Managed by YAML</span>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {state.data && (
            <Button
              className="button-secondary"
              disabled={
                enable.isPending || !state.data.configured || isManaged('rssProxy', 'settings')
              }
              onClick={() => enable.mutate(!state.data.enabled)}
            >
              {enable.isPending
                ? 'Saving…'
                : state.data.enabled
                  ? 'Disable RSS proxy'
                  : 'Enable RSS proxy'}
            </Button>
          )}
          {!editorOpen && (
            <Button
              className="button-primary"
              disabled={!state.data?.configured || !profiles.isSuccess}
              onClick={() => {
                setCreating(true);
                setMessage('');
              }}
            >
              Create RSS feed
            </Button>
          )}
        </div>
      </header>
      {state.data?.enabled && (
        <p className="text-sm text-zinc-400">
          If this Toolbox subscription uses an internal hostname or private IP, allow that hostname
          on the Audiobookshelf server with{' '}
          <code>SSRF_REQUEST_FILTER_WHITELIST=toolbox.internal</code>
          and restart ABS. Alternatively, <code>DISABLE_SSRF_REQUEST_FILTER=1</code> disables the
          ABS filter for all destinations.
        </p>
      )}
      <QueryStatus query={state} label="RSS proxy" />
      <QueryStatus query={profiles} label="output profiles" />
      {state.data && !state.data.configured && (
        <p>Set APP_MASTER_KEY on the server to encrypt feed URLs and enable the proxy.</p>
      )}
      {[enable.error, loadEdit.error, remove.error].filter(Boolean).map((error, index) => (
        <p key={index} role="alert">
          {error?.message}
        </p>
      ))}
      {message && <p role="status">{message}</p>}
      {loadEdit.isPending && <p role="status">Loading RSS feed…</p>}
      {(creating || editing) && profiles.data && (
        <RssFeedEditor
          key={editing?.id ?? 'create'}
          feed={editing ?? undefined}
          profiles={profiles.data}
          onCancel={closeEditor}
          onSaved={() => {
            setMessage(editing ? 'RSS feed updated.' : 'RSS feed created.');
            closeEditor();
            void refresh();
          }}
        />
      )}
      {state.data?.feeds.length === 0 && <p className="panel">No RSS feeds configured.</p>}
      {state.data?.feeds.map((feed) => (
        <article className="panel space-y-3" key={feed.id}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2>{feed.name}</h2>
            <ConfigActions kind="rssFeeds" id={feed.id} />
            <div className="flex gap-2">
              <Button
                className="button-secondary"
                disabled={
                  editorOpen ||
                  !profiles.isSuccess ||
                  remove.isPending ||
                  isManaged('rssFeeds', feed.id)
                }
                onClick={() => loadEdit.mutate(feed.id)}
              >
                Edit
              </Button>
              <Button
                className="button-secondary"
                disabled={editorOpen || remove.isPending || isManaged('rssFeeds', feed.id)}
                onClick={() => remove.mutate(feed.id)}
              >
                Delete
              </Button>
            </div>
          </div>
          <p>
            Output profile:{' '}
            {profiles.data?.find((profile) => profile.id === feed.profileId)?.name ?? 'Loading…'}
          </p>
          <p>
            Cache:{' '}
            {feed.cacheDays === 0
              ? 'No retention'
              : `${feed.cacheDays} ${feed.cacheDays === 1 ? 'day' : 'days'}`}
          </p>
          <label className="field">
            Private subscription URL
            <Input
              readOnly
              value={feed.subscriptionUrl}
              onFocus={(event) => event.target.select()}
            />
          </label>
        </article>
      ))}
      {profiles.isSuccess && (
        <OutputProfileForm
          rssOptions
          profiles={profiles.data}
          onSaved={() => void client.invalidateQueries({ queryKey: ['conversion-profiles'] })}
        />
      )}
    </section>
  );
}
