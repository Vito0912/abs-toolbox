import { ConfigActions, useConfiguration } from '../../lib/configuration.js';
import { QueryStatus, StatusBadge } from '../../components/ui/state.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { serverResponseSchema } from '@abs-toolbox/contracts/api';
import { api } from '../../lib/api.js';
import { ServerForm } from './server-form.js';
import { ServerEditForm } from './server-edit-form.js';
import { UserCapture } from './user-capture.js';

export function ServersPage() {
  const { isManaged } = useConfiguration();
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const servers = useQuery({
    queryKey: ['servers'],
    queryFn: async () => z.array(serverResponseSchema).parse((await api.servers()).body),
  });

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1>Servers</h1>
        {!showAddForm && !editingId && (
          <Button className="button-primary" onClick={() => setShowAddForm(true)}>
            Create server
          </Button>
        )}
      </header>

      {servers.data?.map((server) => (
        <section className="panel" key={server.id}>
          <div className="flex items-center justify-between">
            <div>
              <h2 className="mb-1">{server.name}</h2>
              <p className="text-sm text-zinc-400">{server.url}</p>
            </div>
            <div className="flex items-center gap-3">
              <ConfigActions kind="servers" id={server.id} />
              <StatusBadge status={server.adminSocketConnected ? 'Connected' : 'Disconnected'} />
              <Button
                className="button-secondary"
                disabled={isManaged('servers', server.id)}
                onClick={() => setEditingId(editingId === server.id ? null : server.id)}
              >
                {editingId === server.id ? 'Close editor' : 'Edit'}
              </Button>
            </div>
          </div>
          {editingId === server.id && (
            <ServerEditForm
              server={server}
              onCancel={() => setEditingId(null)}
              onSaved={() => {
                setEditingId(null);
                void queryClient.invalidateQueries({ queryKey: ['servers'] });
                void queryClient.invalidateQueries({ queryKey: ['system'] });
              }}
            />
          )}
          <fieldset disabled={isManaged('servers', server.id)}>
            <UserCapture server={server} />
          </fieldset>
        </section>
      ))}

      <QueryStatus query={servers} label="servers" />
      {servers.isSuccess && servers.data.length === 0 && (
        <div className="panel text-sm text-zinc-400">No servers configured yet.</div>
      )}
      {showAddForm && (
        <ServerForm onSaved={() => setShowAddForm(false)} onCancel={() => setShowAddForm(false)} />
      )}
    </section>
  );
}
