import { useState } from 'react';
import { displayValue } from './format.js';
import type {
  LibraryListProps,
  LiveSummaryProps,
  RankedListProps,
  SessionListProps,
} from './types.js';

export function LiveSummary({ values, fields }: LiveSummaryProps) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-4">
      {fields.map((field) => (
        <div key={field.key} className="min-w-0">
          <dt className="text-sm text-zinc-400">{field.label}</dt>
          <dd className="mt-1 break-words text-lg font-medium tabular-nums">
            {displayValue(values[field.key])}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function SessionList({ sessions, available, failed }: SessionListProps) {
  return (
    <section className="space-y-3" aria-label="Open sessions">
      <h4 className="font-medium">Open sessions{available ? ` (${sessions.length})` : ''}</h4>
      {failed && (
        <p role="alert">Open sessions could not refresh. Showing the last available snapshot.</p>
      )}
      {!available && !failed && (
        <p className="text-sm text-zinc-400">Session data has not been collected.</p>
      )}
      {available && sessions.length === 0 && (
        <p className="text-sm text-zinc-400">No open sessions.</p>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        {sessions.map((session) => (
          <article
            key={session.id}
            aria-label={`${session.username} · ${session.client}`}
            className="space-y-3 rounded-md border border-zinc-800 p-4"
          >
            <header className="flex flex-wrap items-baseline justify-between gap-2">
              <h5 className="font-medium">{session.username}</h5>
              <span className="text-sm text-zinc-400">{session.client}</span>
            </header>
            <p className="break-words">{session.title}</p>
            <p className="text-sm text-zinc-400">
              {[
                ...new Set([session.device, session.platform, session.library].filter(Boolean)),
              ].join(' · ')}
            </p>
            {session.values.progress_ratio && (
              <progress
                aria-label={`${session.client} progress`}
                className="block h-2 w-full accent-zinc-400"
                max={1}
                value={session.values.progress_ratio.value}
              />
            )}
            <p className="text-sm tabular-nums">
              {displayValue(session.values.position_seconds)} /{' '}
              {displayValue(session.values.duration_seconds)}
            </p>
            <LiveSummary
              values={session.values}
              fields={[
                { key: 'progress_ratio', label: 'Progress' },
                { key: 'remaining_seconds', label: 'Remaining' },
                { key: 'listening_seconds', label: 'Listening this session' },
              ]}
            />
            <dl className="grid gap-2 text-xs text-zinc-400 sm:grid-cols-2">
              <div>
                <dt>Opened</dt>
                <dd>{displayValue(session.values.started_timestamp_seconds)}</dd>
              </div>
              <div>
                <dt>Updated</dt>
                <dd>{displayValue(session.values.updated_timestamp_seconds)}</dd>
              </div>
            </dl>
          </article>
        ))}
      </div>
    </section>
  );
}

function RankedList({ title, items, valueLabel }: RankedListProps) {
  if (items.length === 0) {
    return null;
  }
  return (
    <section className="space-y-2">
      <h5 className="font-medium">{title}</h5>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="border-b border-zinc-800">
              <th className="p-2">Item</th>
              <th className="p-2 text-right">{valueLabel}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-b border-zinc-800/60">
                <th scope="row" className="p-2 font-normal">
                  {item.title}
                </th>
                <td className="whitespace-nowrap p-2 text-right tabular-nums">
                  {displayValue(item.value)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function LibraryList({ libraries }: LibraryListProps) {
  const [libraryId, setLibraryId] = useState('');
  const selected = libraries.find((library) => library.id === libraryId);
  if (libraries.length === 0) {
    return null;
  }

  return (
    <section className="space-y-3">
      <h4 className="font-medium">Libraries</h4>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Library overview</caption>
          <thead>
            <tr className="border-b border-zinc-800">
              <th className="p-2">Library</th>
              <th className="p-2 text-right">Items</th>
              <th className="p-2 text-right">Storage</th>
              <th className="p-2 text-right">Audio duration</th>
              <th className="p-2 text-right">Authors</th>
              <th className="p-2 text-right">Series</th>
            </tr>
          </thead>
          <tbody>
            {libraries.map((library) => (
              <tr key={library.id} className="border-b border-zinc-800/60">
                <th scope="row" className="p-2 font-normal">
                  {library.name}
                </th>
                {['items', 'size_bytes', 'duration_seconds', 'authors', 'series'].map((field) => (
                  <td key={field} className="whitespace-nowrap p-2 text-right tabular-nums">
                    {displayValue(library.values[field])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="field">
        Library details
        <select
          className="select"
          value={selected?.id ?? ''}
          onChange={(event) => setLibraryId(event.target.value)}
        >
          <option value="">Select a library</option>
          {libraries.map((library) => (
            <option key={library.id} value={library.id}>
              {library.name}
            </option>
          ))}
        </select>
      </label>
      {selected && (
        <div className="space-y-4">
          <LiveSummary
            values={selected.values}
            fields={[
              { key: 'audio_tracks', label: 'Audio tracks' },
              { key: 'episodes', label: 'Episodes' },
              { key: 'genres', label: 'Genres' },
              { key: 'tags', label: 'Tags' },
              { key: 'narrators', label: 'Narrators' },
              { key: 'publishers', label: 'Publishers' },
              { key: 'languages', label: 'Languages' },
            ]}
          />
          <div className="grid gap-6 xl:grid-cols-2">
            <RankedList title="Largest items" items={selected.largest} valueLabel="Size" />
            <RankedList title="Longest items" items={selected.longest} valueLabel="Duration" />
          </div>
        </div>
      )}
    </section>
  );
}
