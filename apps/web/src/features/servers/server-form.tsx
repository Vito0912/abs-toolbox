import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useQueryClient } from '@tanstack/react-query';
import { serverInputSchema, serverTestResponseSchema } from '@abs-toolbox/contracts/api';
import { api } from '../../lib/api.js';
import { z } from 'zod';
import type { ServerFormProps, ServerFormValues, ServerTestResult } from './types.js';

export function ServerForm({ onSaved, onCancel }: ServerFormProps) {
  const form = useForm<ServerFormValues>({
    defaultValues: { name: '', url: '', adminApiToken: '' },
  });
  const queryClient = useQueryClient();
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<ServerTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const values = (): ServerFormValues | null => {
    const parsed = serverInputSchema.safeParse(form.getValues());
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid server details');
      return null;
    }
    setError(null);
    return parsed.data;
  };
  const test = async () => {
    const input = values();
    if (!input) {
      return;
    }
    setTesting(true);
    try {
      setResult(serverTestResponseSchema.parse((await api.testServer({ body: input })).body));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setTesting(false);
    }
  };
  const save = async () => {
    const input = values();
    if (!input) {
      return;
    }
    setSaving(true);
    try {
      const response = await api.createServer({ body: input });
      if (response.status !== 201) {
        const failure = z.object({ error: z.string() }).safeParse(response.body);
        throw new Error(failure.success ? failure.data.error : 'Could not save server');
      }
      form.reset();
      setResult(null);
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['servers'] });
      await queryClient.invalidateQueries({ queryKey: ['system'] });
      onSaved?.();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="panel mt-8">
      <h2>Create server</h2>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="field">
          Server name
          <input {...form.register('name')} autoComplete="off" placeholder="Home ABS" />
        </label>
        <label className="field">
          Server URL
          <input {...form.register('url')} type="url" placeholder="https://abs.example.com" />
        </label>
        <label className="field md:col-span-2">
          Admin API token
          <input {...form.register('adminApiToken')} type="password" autoComplete="off" />
        </label>
      </div>
      <div className="mt-5 flex gap-3">
        <Button
          className="button-secondary"
          onClick={() => {
            void test();
          }}
          disabled={testing}
        >
          {testing ? 'Testing…' : 'Test connection'}
        </Button>
        <Button
          className="button-primary"
          onClick={() => {
            void save();
          }}
          disabled={saving}
        >
          {saving ? 'Saving…' : 'Create server'}
        </Button>
        {onCancel && (
          <Button className="button-secondary" disabled={saving || testing} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      {result && (
        <div className="mt-5 text-sm">
          <div>REST API: {result.rest ? '✓' : '✗'}</div>
          <div>Admin identity: {result.adminIdentity ? '✓' : '✗'}</div>
          <div>Socket.IO: {result.socket ? '✓' : '✗'}</div>
          <div>Libraries: {result.libraries}</div>
          {result.error && <p className="mt-2 text-amber-300">{result.error}</p>}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-4 text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
