import { QueryStatus } from '../../components/ui/state.js';
import { DisabledHint } from '../../components/ui/disabled-hint.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '../../lib/api.js';
import { conversionPreviewSchema, libraryResponseSchema } from '@abs-toolbox/contracts/api';
import type { SimulationProps } from './types.js';

const bookSchema = z.object({ id: z.string(), title: z.string() });

export function Simulation({ servers, policies }: SimulationProps) {
  const [serverId, setServerId] = useState('');
  const [libraryId, setLibraryId] = useState('');
  const [policyId, setPolicyId] = useState('');
  const [search, setSearch] = useState('');
  const [itemId, setItemId] = useState('');

  const libraries = useQuery({
    queryKey: ['server-libraries', serverId],
    enabled: !!serverId,
    queryFn: async () =>
      z
        .array(libraryResponseSchema)
        .parse((await api.serverLibraries({ params: { id: serverId } })).body),
  });

  const books = useQuery({
    queryKey: ['book-search', serverId, libraryId, search],
    enabled: !!serverId && !!libraryId && search.trim().length >= 2,
    queryFn: async () =>
      z.array(bookSchema).parse(
        (
          await api.searchLibraryBooks({
            params: { serverId, libraryId },
            query: { q: search.trim() },
          })
        ).body,
      ),
  });

  const preview = useMutation({
    mutationFn: async () =>
      conversionPreviewSchema.parse(
        (await api.previewConversion({ body: { serverId, itemId, policyId } })).body,
      ),
  });

  const availablePolicies = policies.filter(
    (policy) =>
      (!policy.serverId || policy.serverId === serverId) &&
      (!policy.libraryId || policy.libraryId === libraryId),
  );

  return (
    <section className="panel space-y-5">
      <div>
        <h2 className="mb-1">Simulate a conversion</h2>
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
              setItemId('');
              setPolicyId('');
              setSearch('');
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
                setItemId('');
                setPolicyId('');
                setSearch('');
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
        <label className="field">
          Policy
          <select
            className="select"
            value={policyId}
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
      </div>

      <DisabledHint reason={!libraryId ? 'Select a library first.' : undefined}>
        <label className="field">
          Find a book
          <input
            placeholder="Search book title"
            value={search}
            disabled={!libraryId}
            onChange={(event) => {
              setSearch(event.target.value);
              setItemId('');
              preview.reset();
            }}
          />
        </label>
      </DisabledHint>

      {books.data && (
        <div className="max-h-52 overflow-auto rounded-lg border border-zinc-800">
          {books.data.length ? (
            books.data.map((book) => (
              <button
                key={book.id}
                className={`block w-full border-b border-zinc-800 px-4 py-2 text-left text-sm last:border-b-0 ${itemId === book.id ? 'bg-zinc-500/10 text-zinc-100' : 'hover:bg-zinc-800'}`}
                onClick={() => {
                  setItemId(book.id);
                  preview.reset();
                }}
              >
                {book.title}
              </button>
            ))
          ) : (
            <p className="px-4 py-3 text-sm text-zinc-400">No matching books.</p>
          )}
        </div>
      )}

      <Button
        className="button-secondary"
        disabled={!itemId || !policyId || preview.isPending}
        onClick={() => preview.mutate()}
      >
        {preview.isPending ? 'Previewing…' : 'Preview rule decision'}
      </Button>

      {libraries.isError && (
        <p role="alert" className="text-sm text-red-400">
          Could not load libraries.
        </p>
      )}
      {books.isFetching && (
        <p role="status" className="text-sm text-zinc-400">
          Searching books…
        </p>
      )}
      {books.isError && (
        <p role="alert" className="text-sm text-red-400">
          Could not search books.
        </p>
      )}
      {preview.isError && (
        <p role="alert" className="text-sm text-red-400">
          {preview.error.message}
        </p>
      )}
      {preview.data?.source && (
        <div className="rounded-lg border border-zinc-700 bg-zinc-950 p-4 text-sm">
          <div>
            Source: {preview.data.source.codec}
            {preview.data.source.bitrateKbps != null &&
              ` · ${preview.data.source.bitrateKbps} kbps`}
            {preview.data.source.channels != null &&
              ` · ${preview.data.source.channels === 1 ? 'Mono' : `${preview.data.source.channels} channels`}`}
          </div>
          <div className="mt-2 font-medium">{preview.data.decision?.action ?? 'Unavailable'}</div>
          <div className="mt-1 text-zinc-400">{preview.data.decision?.reasons.join(' · ')}</div>
        </div>
      )}
    </section>
  );
}
