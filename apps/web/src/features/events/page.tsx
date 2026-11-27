import { QueryStatus } from '../../components/ui/state.js';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  absEventResponseSchema,
  absUserSchema,
  serverResponseSchema,
} from '@abs-toolbox/contracts/api';
import { api } from '../../lib/api.js';
import { useRealtime } from '../../realtime/provider.js';
import type { AbsEventRecord } from './types.js';

export function EventsPage() {
  const [serverId, setServerId] = useState('');
  const [selected, setSelected] = useState<AbsEventRecord | null>(null);
  const queryClient = useQueryClient();
  const { socket, subscribe } = useRealtime();

  const servers = useQuery({
    queryKey: ['servers'],
    queryFn: async () => z.array(serverResponseSchema).parse((await api.servers()).body),
  });

  const events = useQuery({
    queryKey: ['events', serverId],
    queryFn: async () =>
      z
        .array(absEventResponseSchema)
        .parse((await api.events({ query: { serverId: serverId || undefined } })).body),
  });

  const users = useQuery({
    queryKey: ['server-users', selected?.serverId],
    enabled: !!selected?.serverId,
    queryFn: async () =>
      z
        .array(absUserSchema)
        .parse((await api.serverUsers({ params: { id: selected?.serverId ?? '' } })).body),
  });

  useEffect(() => {
    if (!serverId) {
      return;
    }

    const unsubscribe = subscribe(`events:${serverId}`);
    const onEvent = (event: AbsEventRecord) => {
      queryClient.setQueryData<AbsEventRecord[]>(['events', serverId], (current) =>
        [event, ...(current ?? []).filter((entry) => entry.id !== event.id)].slice(0, 200),
      );
    };

    socket.on('event.raw', onEvent);

    return () => {
      socket.off('event.raw', onEvent);
      unsubscribe();
    };
  }, [queryClient, serverId, socket, subscribe]);

  return (
    <section className="space-y-6">
      <header>
        <h1>Event Explorer</h1>
      </header>

      <div className="panel">
        <label className="field max-w-sm">
          Server
          <select
            className="select"
            value={serverId}
            onChange={(event) => {
              setServerId(event.target.value);
              setSelected(null);
            }}
          >
            <option value="">All servers · recent history</option>
            {servers.data?.map((server) => (
              <option key={server.id} value={server.id}>
                {server.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <QueryStatus query={events} label="events" />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.8fr)]">
        <div className="panel overflow-x-auto">
          <h2>Recent events</h2>
          {events.data?.length ? (
            <div className="divide-y divide-zinc-800">
              {events.data.map((event) => (
                <button
                  key={event.id}
                  className="flex w-full items-center justify-between gap-5 py-3 text-left text-sm hover:text-zinc-100"
                  onClick={() => setSelected(event)}
                >
                  <span>
                    <span className="block font-medium">{event.eventName}</span>
                    <span className="text-xs text-zinc-500">
                      {servers.data?.find((server) => server.id === event.serverId)?.name ??
                        'ABS server'}{' '}
                      · {event.connectionKind === 'admin' ? 'Admin socket' : 'User socket'}
                      {event.domainEvent ? ` · ${event.domainEvent.type}` : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-xs text-zinc-400">
                    <span className="block">{new Date(event.receivedAt).toLocaleString()}</span>
                    <span
                      className={
                        event.validation === 'valid' ? 'text-emerald-400' : 'text-amber-400'
                      }
                    >
                      {event.validation === 'unknown' ? '' : event.validation}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : events.isSuccess ? (
            <p className="text-sm text-zinc-400">No events have been received yet.</p>
          ) : null}
        </div>

        <div className="panel min-w-0">
          <h2>Event detail</h2>
          {selected ? (
            <div className="space-y-4 text-sm">
              <dl className="grid grid-cols-2 gap-2">
                <dt className="text-zinc-400">Event</dt>
                <dd>{selected.eventName}</dd>
                {selected.audience && selected.audience !== 'unknown' && (
                  <>
                    <dt className="text-zinc-400">Audience</dt>
                    <dd>{selected.audience}</dd>
                  </>
                )}
                {selected.validation && selected.validation !== 'unknown' && (
                  <>
                    <dt className="text-zinc-400">Validation</dt>
                    <dd>{selected.validation}</dd>
                  </>
                )}
                <dt className="text-zinc-400">Connection</dt>
                <dd>{selected.connectionKind === 'admin' ? 'Admin socket' : 'User socket'}</dd>
                <dt className="text-zinc-400">Socket user</dt>
                <dd>
                  {users.data?.find((user) => user.userId === selected.userId)?.username ??
                    (selected.connectionKind === 'admin' ? 'Admin' : 'User unavailable')}
                </dd>
              </dl>
              {selected.domainEvent && (
                <div>
                  <h3 className="mb-2 font-medium">Normalized domain event</h3>
                  <pre className="max-h-[24rem] overflow-auto rounded-lg bg-zinc-950 p-4 text-xs text-zinc-300">
                    {JSON.stringify(selected.domainEvent, null, 2)}
                  </pre>
                </div>
              )}
              {selected.validation === 'invalid' && (
                <p className="text-amber-300">
                  The payload does not match this event’s expected format. Original data is shown
                  below.
                </p>
              )}
              <div>
                <h3 className="mb-2 font-medium">Original ABS payload</h3>
                <pre className="max-h-[32rem] overflow-auto rounded-lg bg-zinc-950 p-4 text-xs text-zinc-300">
                  {JSON.stringify(selected.payload, null, 2)}
                </pre>
              </div>
            </div>
          ) : (
            <p className="text-sm text-zinc-400">
              Choose an event to inspect its payload and source.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
