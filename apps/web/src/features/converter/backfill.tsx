import { QueryStatus } from '../../components/ui/state.js';
import { DisabledHint } from '../../components/ui/disabled-hint.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { conversionBackfillPreviewSchema, libraryResponseSchema } from '@abs-toolbox/contracts/api';
import { api } from '../../lib/api.js';
import type { BackfillProps } from './types.js';

function responseError(body: unknown): Error {
  const parsed = z.object({ error: z.string() }).safeParse(body);
  return new Error(parsed.success ? parsed.data.error : 'The request failed');
}

export function Backfill({ servers, policies }: BackfillProps) {
  const [serverId, setServerId] = useState('');
  const [libraryId, setLibraryId] = useState('');
  const [policyId, setPolicyId] = useState('');

  const libraries = useQuery({
    queryKey: ['server-libraries', serverId],
    enabled: !!serverId,
    queryFn: async () =>
      z
        .array(libraryResponseSchema)
        .parse((await api.serverLibraries({ params: { id: serverId } })).body),
  });

  const preview = useMutation({
    mutationFn: async () => {
      const response = await api.previewConversionBackfill({
        body: { serverId, libraryId, policyId },
      });
      if (response.status !== 200) {
        throw responseError(response.body);
      }
      return conversionBackfillPreviewSchema.parse(response.body);
    },
  });

  const start = useMutation({
    mutationFn: async () => {
      const response = await api.startConversionBackfill({
        body: { serverId, libraryId, policyId },
      });
      if (response.status !== 202) {
        throw responseError(response.body);
      }
      return response.body;
    },
  });

  const availablePolicies = policies.filter(
    (policy) =>
      policy.enabled &&
      (!policy.serverId || policy.serverId === serverId) &&
      (!policy.libraryId || policy.libraryId === libraryId),
  );
  const ready = !!serverId && !!libraryId && !!policyId;

  return (
    <section className="panel space-y-5">
      <div>
        <h2 className="mb-1">Backfill a library</h2>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <label className="field">
          Server
          <select
            className="select"
            value={serverId}
            onChange={(event) => {
              setServerId(event.target.value);
              setLibraryId('');
              setPolicyId('');
              preview.reset();
            }}
          >
            <option value="">Choose server</option>
            {servers.map((server) => (
              <option key={server.id} value={server.id}>
                {server.name}
              </option>
            ))}
          </select>
        </label>
        <DisabledHint
          reason={
            !serverId
              ? 'Select a server first.'
              : libraries.isPending
                ? 'Loading libraries…'
                : libraries.isError
                  ? 'Libraries could not be loaded. Use Retry below.'
                  : libraries.data?.length === 0
                    ? 'This server has no available libraries.'
                    : undefined
          }
        >
          <label className="field">
            Library
            <select
              className="select"
              value={libraryId}
              disabled={!serverId || !libraries.isSuccess}
              onChange={(event) => {
                setLibraryId(event.target.value);
                setPolicyId('');
                preview.reset();
              }}
            >
              <option value="">Choose library</option>
              {libraries.data?.map((library) => (
                <option key={library.id} value={library.id}>
                  {library.name}
                </option>
              ))}
            </select>
          </label>
        </DisabledHint>
        {serverId && <QueryStatus query={libraries} label="libraries" compact />}
        <DisabledHint reason={!libraryId ? 'Select a library first.' : undefined}>
          <label className="field">
            Policy
            <select
              className="select"
              value={policyId}
              disabled={!libraryId}
              onChange={(event) => {
                setPolicyId(event.target.value);
                preview.reset();
              }}
            >
              <option value="">Choose policy</option>
              {availablePolicies.map((policy) => (
                <option key={policy.id} value={policy.id}>
                  {policy.name}
                </option>
              ))}
            </select>
          </label>
        </DisabledHint>
      </div>

      <Button
        className="button-secondary"
        disabled={!ready || preview.isPending}
        onClick={() => preview.mutate()}
      >
        {preview.isPending ? 'Reviewing library…' : 'Preview backfill'}
      </Button>

      {preview.isError && <p className="text-sm text-rose-400">{preview.error.message}</p>}
      {preview.data && (
        <div className="space-y-4 rounded-lg border border-zinc-700 bg-zinc-950 p-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <strong className="block text-xl">{preview.data.scanned}</strong>
              <span className="text-zinc-400">Scanned</span>
            </div>
            <div>
              <strong className="block text-xl text-zinc-100">{preview.data.wouldConvert}</strong>
              <span className="text-zinc-400">Would convert</span>
            </div>
            <div>
              <strong className="block text-xl">{preview.data.compliant}</strong>
              <span className="text-zinc-400">Compliant</span>
            </div>
            <div>
              <strong className="block text-xl">{preview.data.excluded}</strong>
              <span className="text-zinc-400">No matching rule</span>
            </div>
            <div>
              <strong className="block text-xl">{preview.data.unavailable}</strong>
              <span className="text-zinc-400">Unavailable</span>
            </div>
          </div>
          <Button
            className="button-primary"
            disabled={start.isPending || preview.data.wouldConvert === 0}
            onClick={() => start.mutate()}
          >
            {start.isPending ? 'Queueing…' : 'Start backfill'}
          </Button>
        </div>
      )}

      {start.isSuccess && (
        <p className="text-sm text-emerald-400">
          Backfill queued. Follow its progress on the Jobs page.
        </p>
      )}
      {start.isError && <p className="text-sm text-rose-400">{start.error.message}</p>}
    </section>
  );
}
