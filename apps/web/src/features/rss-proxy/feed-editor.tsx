import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, responseError } from '../../lib/api.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import type { RssFeedEditorProps } from './types.js';

export function RssFeedEditor({ feed, profiles, onSaved, onCancel }: RssFeedEditorProps) {
  const [name, setName] = useState(feed?.name ?? '');
  const [sourceUrl, setSourceUrl] = useState('');
  const [profileId, setProfileId] = useState(feed?.profileId ?? '');
  const [cacheDays, setCacheDays] = useState(feed?.cacheDays ?? 0);
  const [keepHeader, setKeepHeader] = useState(Boolean(feed?.headerNames.length));
  const [headerName, setHeaderName] = useState('');
  const [headerValue, setHeaderValue] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name,
        sourceUrl,
        profileId,
        cacheDays,
        headerName: keepHeader ? undefined : headerName || undefined,
        headerValue: keepHeader ? undefined : headerValue || undefined,
      };
      const result = feed
        ? await api.updateRssFeed({
            params: { id: feed.id },
            body: { ...body, sourceUrl: sourceUrl || undefined, keepExistingHeader: keepHeader },
          })
        : await api.createRssFeed({ body });
      if (result.status !== 200 && result.status !== 201) {
        throw new Error(responseError(result.body));
      }
    },
    onSuccess: onSaved,
  });
  return (
    <form
      className="panel space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!save.isPending) {
          save.mutate();
        }
      }}
    >
      <h2>{feed ? 'Edit RSS feed' : 'Create RSS feed'}</h2>
      <fieldset disabled={save.isPending} className="space-y-4">
        <label className="field">
          Name
          <Input
            required
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="field">
          Source feed URL
          <Input
            required={!feed}
            placeholder={feed ? 'Saved URL hidden; leave blank to keep it' : undefined}
            type="url"
            maxLength={8192}
            autoComplete="off"
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.target.value)}
          />
        </label>
        {Boolean(feed?.headerNames.length) && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={keepHeader}
              onChange={(event) => setKeepHeader(event.target.checked)}
            />
            Keep saved source headers
          </label>
        )}
        {!keepHeader && (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="field">
              Custom header name
              <Input
                autoComplete="off"
                value={headerName}
                maxLength={200}
                onChange={(event) => setHeaderName(event.target.value)}
              />
            </label>
            <label className="field">
              Custom header value
              <Input
                type="password"
                autoComplete="new-password"
                value={headerValue}
                maxLength={8192}
                onChange={(event) => setHeaderValue(event.target.value)}
              />
            </label>
          </div>
        )}
        <label className="field">
          Output profile
          <select
            aria-label="Output profile"
            className="select"
            required
            value={profileId}
            onChange={(event) => setProfileId(event.target.value)}
          >
            <option value="">Select an output profile</option>
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Cache duration (days)
          <Input
            type="number"
            required
            min={0}
            max={365}
            step={1}
            value={cacheDays}
            onChange={(event) => setCacheDays(Number(event.target.value))}
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" className="button-secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"
            className="button-primary"
            disabled={
              !name.trim() ||
              (!feed && !sourceUrl) ||
              !profileId ||
              !Number.isInteger(cacheDays) ||
              cacheDays < 0 ||
              cacheDays > 365
            }
          >
            {save.isPending ? 'Saving…' : 'Save RSS feed'}
          </Button>
        </div>
      </fieldset>
      {save.error && <p role="alert">{save.error.message}</p>}
    </form>
  );
}
