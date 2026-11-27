import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { absMetricsDataSchema } from '@abs-toolbox/contracts/api';
import { api, responseError } from '../../lib/api.js';
import { QueryStatus } from '../../components/ui/state.js';
import { buildLiveModel } from './live-model.js';
import { displayValue } from './format.js';
import { LibraryList, LiveSummary, SessionList } from './live-panels.js';
import type { StatisticsProps } from './types.js';

function UserDetails({ server }: StatisticsProps) {
  const [userId, setUserId] = useState('');
  const users = buildLiveModel(server).users;
  const selected = users.find((user) => user.id === userId);
  const details = useQuery({
    queryKey: ['abs-metrics-data', server.serverId, userId],
    enabled: Boolean(selected),
    gcTime: 0,
    queryFn: async () => {
      const result = await api.absMetricsData({
        query: { serverId: server.serverId, userId },
        cache: 'no-store',
      });
      if (result.status !== 200) {
        throw new Error(responseError(result.body));
      }
      return absMetricsDataSchema.parse(result.body);
    },
    refetchInterval: 5000,
  });
  const snapshot = details.data?.enabled
    ? details.data.servers.find((entry) => entry.serverId === server.serverId)
    : undefined;
  const model = snapshot ? buildLiveModel(snapshot) : undefined;
  const profile = model?.users.find((user) => user.id === userId);
  const group =
    snapshot?.groups.find((group) => group.name === 'profiles') ??
    snapshot?.groups.find((group) => group.name === 'users');
  const userError = snapshot?.userErrors.find((error) => error.userId === userId);
  const failed = Boolean(userError || (group?.error && snapshot?.userErrors.length === 0));

  return (
    <section className="space-y-4">
      <h4 className="font-medium">Users</h4>
      {users.length === 0 ? (
        <p className="text-sm text-zinc-400">User data has not been collected.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">User presence</caption>
              <thead>
                <tr className="border-b border-zinc-800">
                  <th className="p-2">User</th>
                  <th className="p-2">Online</th>
                  <th className="p-2 text-right">Open sessions</th>
                  <th className="p-2">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id} className="border-b border-zinc-800/60">
                    <th scope="row" className="p-2 font-normal">
                      {user.name}
                    </th>
                    <td className="p-2">{displayValue(user.values.online)}</td>
                    <td className="p-2 text-right tabular-nums">
                      {displayValue(user.values.active_sessions)}
                    </td>
                    <td className="whitespace-nowrap p-2 text-zinc-400">
                      {displayValue(user.values.last_online_timestamp_seconds)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label className="field">
            User details
            <select
              className="select"
              value={selected?.id ?? ''}
              onChange={(event) => setUserId(event.target.value)}
            >
              <option value="">Select a user</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {selected && (
        <>
          <QueryStatus query={details} label="user details" />
          {snapshot && (
            <section className="space-y-4" aria-label={`${selected.name} current progress`}>
              {failed && (
                <p role="alert">
                  {userError?.message ?? 'User statistics could not refresh.'}{' '}
                  {group?.lastSync
                    ? 'Showing the last available snapshot.'
                    : 'Progress data is unavailable.'}
                </p>
              )}
              <LiveSummary
                values={profile?.values ?? selected.values}
                fields={[
                  { key: 'enabled', label: 'Account enabled' },
                  { key: 'locked', label: 'Account locked' },
                  { key: 'in_progress_items', label: 'Items in progress' },
                  { key: 'in_progress_remaining_seconds', label: 'Remaining audio' },
                ]}
              />
              <h5 className="font-medium">Current progress</h5>
              {model?.items.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <caption className="sr-only">Current progress</caption>
                    <thead>
                      <tr className="border-b border-zinc-800">
                        <th className="p-2">Item</th>
                        <th className="p-2 text-right">Audio progress</th>
                        <th className="p-2 text-right">Ebook progress</th>
                        <th className="p-2 text-right">Remaining</th>
                      </tr>
                    </thead>
                    <tbody>
                      {model.items.map((item) => (
                        <tr key={item.id} className="border-b border-zinc-800/60">
                          <th scope="row" className="p-2 font-normal">
                            {item.title}
                            {item.subtitle && (
                              <span className="block text-xs text-zinc-400">{item.subtitle}</span>
                            )}
                          </th>
                          <td className="p-2 text-right tabular-nums">
                            {displayValue(item.values.progress_ratio)}
                          </td>
                          <td className="p-2 text-right tabular-nums">
                            {displayValue(item.values.ebook_progress_ratio)}
                          </td>
                          <td className="whitespace-nowrap p-2 text-right tabular-nums">
                            {displayValue(item.values.remaining_seconds)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                !failed && (
                  <p className="text-sm text-zinc-400">
                    {group?.lastSync
                      ? (profile?.values.in_progress_items?.value ?? 0) > 0
                        ? 'Progress details are unavailable for these items.'
                        : 'No items in progress.'
                      : 'Progress data has not been collected.'}
                  </p>
                )
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}

export function Statistics({ server }: StatisticsProps) {
  const model = buildLiveModel(server);
  const activity = server.groups.find((group) => group.name === 'activity');
  const hasData = server.groups.some((group) => group.samples.length > 0);

  return (
    <section className="space-y-6" aria-label={`${server.name} live dashboard`}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">Live overview</h3>
        {activity?.lastSync && (
          <p className="text-xs text-zinc-400">
            Sessions updated {new Date(activity.lastSync).toLocaleString()}
          </p>
        )}
      </header>
      {!hasData ? (
        <p className="text-sm text-zinc-400">Waiting for the first statistics sync.</p>
      ) : (
        <>
          <LiveSummary
            values={model.totals}
            fields={[
              { key: 'libraries', label: 'Libraries' },
              { key: 'items', label: 'Items' },
              { key: 'users', label: 'Users' },
              { key: 'online_users', label: 'Online users' },
              { key: 'active_sessions', label: 'Open sessions' },
              { key: 'size_bytes', label: 'Storage' },
              { key: 'authors', label: 'Authors' },
              { key: 'series', label: 'Series' },
            ]}
          />
          <SessionList
            sessions={model.sessions}
            available={Boolean(activity?.lastSync)}
            failed={activity?.error ?? false}
          />
          <LibraryList libraries={model.libraries} />
          <UserDetails server={server} />
        </>
      )}
    </section>
  );
}
