import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { z } from 'zod';
import { serverUpdateSchema } from '@abs-toolbox/contracts/api';
import { api } from '../../lib/api.js';
import type { ServerEditFormProps } from './types.js';

export function ServerEditForm({ server, onSaved, onCancel }: ServerEditFormProps) {
  const [name, setName] = useState(server.name);
  const [url, setUrl] = useState(server.url);
  const [adminApiToken, setAdminApiToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const parsed = serverUpdateSchema.safeParse({
      name: name.trim(),
      url: url.trim(),
      ...(adminApiToken ? { adminApiToken } : {}),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid server details');
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response = await api.updateServer({ params: { id: server.id }, body: parsed.data });
      if (response.status !== 200) {
        const failure = z.object({ error: z.string() }).safeParse(response.body);
        throw new Error(failure.success ? failure.data.error : 'Could not update server');
      }

      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-5 space-y-4 border-t border-zinc-800 pt-5">
      <h3 className="font-medium">Edit server connection</h3>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="field">
          Server name
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="field">
          Server URL
          <input type="url" value={url} onChange={(event) => setUrl(event.target.value)} />
        </label>
        <label className="field md:col-span-2">
          Replace admin API token
          <input
            type="password"
            autoComplete="new-password"
            value={adminApiToken}
            onChange={(event) => setAdminApiToken(event.target.value)}
            placeholder="Leave empty to keep the configured token"
          />
        </label>
      </div>
      <p className="text-sm text-zinc-400">
        Connection changes are tested against ABS before they are saved. Disable private user
        capture and revoke Toolbox-managed keys before moving this entry to another URL.
      </p>
      <div className="flex gap-3">
        <Button className="button-primary" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save connection'}
        </Button>
        <Button className="button-secondary" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
