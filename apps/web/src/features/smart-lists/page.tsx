import { ConfigActions, useConfiguration } from '../../lib/configuration.js';
import { ScanSettingsEditor } from '../../components/ui/scan-settings.js';
import { DeleteAction } from '../converter/delete-action.js';
import { DisabledHint } from '../../components/ui/disabled-hint.js';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../components/ui/tabs.js';
import { RuleTextEditor } from '../../components/ui/rule-text-editor.js';
import { QueryStatus, LoadingState, ErrorState, StatusMessage } from '../../components/ui/state.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import {
  libraryResponseSchema,
  filterDataResponseSchema,
  serverResponseSchema,
  smartListResponseSchema,
  smartListInputSchema,
  smartListPreviewResponseSchema,
  smartListSyncRunSchema,
} from '@abs-toolbox/contracts/api';
import { smartRuleSchema, type SmartRule } from '@abs-toolbox/automation/smart-lists';
import { api } from '../../lib/api.js';
import { RuleNodeEditor } from './rule-editor.js';
import { replaceRule, removeRule } from './rule-tree.js';
import type { SmartListPreview, SmartListSummary } from './types.js';

const initialRule: SmartRule = {
  type: 'group',
  operator: 'and',
  children: [{ type: 'predicate', predicate: { field: 'author', operator: 'is', value: '' } }],
};

export function SmartListsPage() {
  const { isManaged } = useConfiguration();
  const queryClient = useQueryClient();
  const servers = useQuery({
    queryKey: ['servers'],
    queryFn: async () => z.array(serverResponseSchema).parse((await api.servers()).body),
  });
  const lists = useQuery({
    queryKey: ['smart-lists'],
    queryFn: async () => z.array(smartListResponseSchema).parse((await api.smartLists()).body),
  });
  const [showEditor, setShowEditor] = useState(false);
  const [textDirty, setTextDirty] = useState(false);
  const [editorMode, setEditorMode] = useState('visual');
  const [serverId, setServerId] = useState('');
  const [libraryId, setLibraryId] = useState('');
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [scanMode, setScanMode] = useState<'manual' | 'on-boot' | 'on-reconnect' | 'interval'>(
    'manual',
  );
  const [scanIntervalMinutes, setScanIntervalMinutes] = useState(60);
  const [enabled, setEnabled] = useState(true);
  const [rule, setRule] = useState<SmartRule>(initialRule);
  const [orderField, setOrderField] = useState<
    'title' | 'author' | 'series' | 'publishedYear' | 'addedAt'
  >('title');
  const [orderDirection, setOrderDirection] = useState<'asc' | 'desc'>('asc');
  const [preview, setPreview] = useState<SmartListPreview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const libraries = useQuery({
    queryKey: ['libraries', serverId],
    enabled: !!serverId,
    queryFn: async () =>
      z
        .array(libraryResponseSchema)
        .parse((await api.serverLibraries({ params: { id: serverId } })).body),
  });
  const filters = useQuery({
    queryKey: ['filter-data', serverId, libraryId],
    enabled: !!serverId && !!libraryId,
    queryFn: async () =>
      filterDataResponseSchema.parse(
        (await api.libraryFilterData({ params: { serverId, libraryId } })).body,
      ),
  });
  const serverLibraries = useQueries({
    queries: (servers.data ?? []).map((server) => ({
      queryKey: ['libraries', server.id],
      queryFn: async () =>
        z
          .array(libraryResponseSchema)
          .parse((await api.serverLibraries({ params: { id: server.id } })).body),
    })),
  });
  const libraryNames = new Map(
    (servers.data ?? []).flatMap((server, index) =>
      (serverLibraries[index]?.data ?? []).map(
        (library) => [`${server.id}:${library.id}`, library.name] as const,
      ),
    ),
  );
  const history = useQuery({
    queryKey: ['smart-list-history', historyId],
    enabled: !!historyId,
    queryFn: async () =>
      z
        .array(smartListSyncRunSchema)
        .parse((await api.smartListHistory({ params: { id: historyId ?? '' } })).body),
  });

  const textSchema = smartListInputSchema
    .extend({ target: z.object({ kind: z.literal('collection') }), rule: smartRuleSchema })
    .strict()
    .superRefine((value, context) => {
      if (!servers.data?.some((server) => server.id === value.serverId))
        context.addIssue({ code: 'custom', path: ['serverId'], message: 'Server not found' });
      if (editingId && (value.serverId !== serverId || value.libraryId !== libraryId))
        context.addIssue({
          code: 'custom',
          path: ['libraryId'],
          message:
            'An existing collection keeps its server and library. Create a new collection to change them.',
        });
    });
  const textValue = {
    serverId,
    libraryId,
    name,
    target: { kind: 'collection' },
    rule,
    order: { field: orderField, direction: orderDirection },
    enabled,
    scanMode,
    scanIntervalMinutes,
  };
  const input = () => ({
    serverId,
    libraryId,
    name,
    target: { kind: 'collection' as const },
    rule: smartRuleSchema.parse(rule),
    order: { field: orderField, direction: orderDirection },
    enabled,
    scanMode,
    scanIntervalMinutes,
  });
  const showFailure = (failure: unknown) =>
    setError(failure instanceof Error ? failure.message : String(failure));
  const runPreview = async () => {
    setError(null);
    setSuccess(null);
    setPreview(null);
    setBusy('preview');
    try {
      setPreview(
        smartListPreviewResponseSchema.parse((await api.previewSmartList({ body: input() })).body),
      );
    } catch (failure) {
      showFailure(failure);
    } finally {
      setBusy(null);
    }
  };
  const save = async () => {
    setError(null);
    setSuccess(null);
    setBusy('save');
    try {
      const response = editingId
        ? await api.updateSmartList({
            params: { id: editingId },
            body: {
              name,
              rule: smartRuleSchema.parse(rule),
              order: { field: orderField, direction: orderDirection },
              enabled,
              scanMode,
              scanIntervalMinutes,
            },
          })
        : await api.createSmartList({ body: input() });
      if (response.status !== (editingId ? 200 : 201)) {
        const parsed = z.object({ error: z.string() }).safeParse(response.body);
        throw new Error(parsed.success ? parsed.data.error : 'Could not save Smart Collection');
      }
      setName('');
      setRule(initialRule);
      setPreview(null);
      setEditingId(null);
      setEnabled(true);
      setScanMode('manual');
      setScanIntervalMinutes(60);
      setTextDirty(false);
      setEditorMode('visual');
      await queryClient.invalidateQueries({ queryKey: ['smart-lists'] });
      setShowEditor(false);
      setSuccess('Collection saved.');
    } catch (failure) {
      showFailure(failure);
    } finally {
      setBusy(null);
    }
  };
  const edit = (list: SmartListSummary) => {
    setShowEditor(true);
    setEditorMode('visual');
    setTextDirty(false);
    setSuccess(null);
    setEditingId(list.id);
    setServerId(list.serverId);
    setLibraryId(list.libraryId);
    setName(list.name);
    setRule(smartRuleSchema.parse(list.rule));
    setOrderField(list.order.field);
    setOrderDirection(list.order.direction);
    setEnabled(list.enabled);
    setScanMode(list.scanMode);
    setScanIntervalMinutes(list.scanIntervalMinutes);
    setPreview(null);
    setError(null);
  };
  const reconcile = async (id: string) => {
    setReconcilingId(id);
    setError(null);
    setSuccess(null);
    try {
      const response = await api.reconcileSmartList({ params: { id } });
      if (response.status !== 202) throw new Error('Could not queue synchronization');
      setSuccess('Synchronization queued.');
      await queryClient.invalidateQueries({ queryKey: ['jobs'] });
    } catch (failure) {
      showFailure(failure);
    } finally {
      setReconcilingId(null);
    }
  };

  function closeEditor() {
    setShowEditor(false);
    setEditingId(null);
    setName('');
    setServerId('');
    setLibraryId('');
    setRule(initialRule);
    setEnabled(true);
    setScanMode('manual');
    setScanIntervalMinutes(60);
    setOrderField('title');
    setOrderDirection('asc');
    setPreview(null);
    setError(null);
    setTextDirty(false);
    setEditorMode('visual');
  }

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1>Smart Collections</h1>
        {!showEditor && (
          <Button
            className="button-primary"
            onClick={() => {
              closeEditor();
              setSuccess(null);
              setShowEditor(true);
            }}
          >
            Create Smart Collection
          </Button>
        )}
      </header>
      <QueryStatus query={lists} label="collections" />
      {lists.isSuccess && !lists.data.length && (
        <p className="text-sm text-zinc-400">No Smart Collections yet.</p>
      )}
      {success && <StatusMessage tone="success">{success}</StatusMessage>}
      {error && <ErrorState message={error} />}
      <div className="grid gap-4 md:grid-cols-2">
        {lists.data?.map((list) => (
          <div key={list.id} className="panel">
            <h2>{list.name}</h2>
            <ConfigActions kind="smartLists" id={list.id} />
            <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
              <dt className="text-zinc-400">Library</dt>
              <dd>
                {libraryNames.get(`${list.serverId}:${list.libraryId}`) ??
                  (serverLibraries[
                    (servers.data ?? []).findIndex((server) => server.id === list.serverId)
                  ]?.isPending
                    ? 'Loading library…'
                    : 'Library unavailable')}
              </dd>
              <dt className="text-zinc-400">Matches</dt>
              <dd>{list.matches} books</dd>
              <dt className="text-zinc-400">Status</dt>
              <dd>{list.status === 'up-to-date' && !list.lastError ? 'Synced' : 'Out of Sync'}</dd>
              <dt className="text-zinc-400">Scan schedule</dt>
              <dd>
                {list.scanMode === 'manual'
                  ? 'Manual recovery scans only'
                  : list.scanMode === 'interval'
                    ? `Every ${list.scanIntervalMinutes} minutes`
                    : list.scanMode === 'on-reconnect'
                      ? 'On WebSocket reconnect'
                      : 'On boot'}
              </dd>
              <dt className="text-zinc-400">Last sync</dt>
              <dd>
                {list.lastReconciledAt
                  ? new Date(list.lastReconciledAt).toLocaleString()
                  : 'Not yet'}
              </dd>
            </dl>
            {list.lastError && <p className="mt-3 text-sm text-rose-400">{list.lastError}</p>}

            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                className="button-secondary"
                disabled={isManaged('smartLists', list.id)}
                onClick={() => edit(list)}
              >
                Edit
              </Button>
              <DeleteAction
                disabled={isManaged('smartLists', list.id)}
                name={list.name}
                description="This stops synchronization and deletes the Toolbox rule and history. The collection in Audiobookshelf is kept."
                onDelete={() => api.deleteSmartList({ params: { id: list.id } })}
                onDeleted={() => {
                  if (editingId === list.id) {
                    closeEditor();
                  }
                  if (historyId === list.id) setHistoryId(null);
                  void queryClient.invalidateQueries({ queryKey: ['smart-lists'] });
                }}
              />
              <Button
                className="button-secondary"
                onClick={() => setHistoryId(historyId === list.id ? null : list.id)}
              >
                History
              </Button>
              <Button
                className="button-secondary"
                disabled={!list.enabled || reconcilingId !== null}
                onClick={() => void reconcile(list.id)}
              >
                {reconcilingId === list.id ? 'Queueing…' : 'Reconcile now'}
              </Button>
            </div>
            {historyId === list.id && (
              <div className="mt-4 border-t border-zinc-800 pt-4 text-sm">
                <h3 className="mb-2 font-medium">Recent synchronizations</h3>
                {history.isPending ? (
                  <LoadingState label="Loading synchronizations…" compact />
                ) : history.isError ? (
                  <ErrorState
                    message="Could not load synchronizations."
                    onRetry={() => {
                      void history.refetch();
                    }}
                  />
                ) : history.data?.length ? (
                  history.data.map((run) => (
                    <div key={run.id} className="row">
                      <span>
                        {new Date(run.startedAt).toLocaleString()} · {run.trigger}
                      </span>
                      <span>
                        {run.status} · +{run.addedCount ?? 0} / −{run.removedCount ?? 0}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-zinc-400">No full synchronizations yet.</p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {showEditor && (
        <div className="panel" aria-busy={busy !== null}>
          <fieldset disabled={busy !== null} className="min-w-0">
            <h2>{editingId ? 'Edit Smart Collection' : 'Create Smart Collection'}</h2>
            <QueryStatus query={servers} label="servers" compact />
            {serverId && <QueryStatus query={libraries} label="libraries" compact />}
            {libraryId && <QueryStatus query={filters} label="filter choices" compact />}
            {scanMode === 'manual' && (
              <p className="text-sm text-zinc-400">
                Only changed books are evaluated automatically. Use Sync now to list library items,
                populate existing matches, or repair missed changes.
              </p>
            )}
            <ScanSettingsEditor
              mode={scanMode}
              interval={scanIntervalMinutes}
              disabled={busy !== null}
              onModeChange={setScanMode}
              onIntervalChange={setScanIntervalMinutes}
            />
            <Tabs
              value={editorMode}
              onValueChange={(mode) => {
                setEditorMode(mode);
                setTextDirty(false);
              }}
            >
              <TabsList aria-label="Collection editor mode">
                <TabsTrigger value="visual">Visual</TabsTrigger>
                <TabsTrigger value="json">JSON</TabsTrigger>
              </TabsList>
              <TabsContent value="visual">
                <div className="grid gap-4 md:grid-cols-3">
                  <label className="field">
                    Name
                    <input
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="Fantasy by Kramer"
                    />
                  </label>
                  <label className="field">
                    Server
                    <select
                      className="select"
                      value={serverId}
                      disabled={!!editingId}
                      title={
                        editingId
                          ? 'The server and library cannot be changed after creation.'
                          : undefined
                      }
                      onChange={(event) => {
                        setServerId(event.target.value);
                        setLibraryId('');
                      }}
                    >
                      <option value="">Select server</option>
                      {servers.data?.map((server) => (
                        <option key={server.id} value={server.id}>
                          {server.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <DisabledHint
                    hoverOnly={!!editingId}
                    reason={
                      editingId
                        ? 'The server and library cannot be changed after creation.'
                        : !serverId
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
                        disabled={!!editingId || !serverId || !libraries.isSuccess}
                        onChange={(event) => setLibraryId(event.target.value)}
                      >
                        <option value="">Select library</option>
                        {libraries.data?.map((library) => (
                          <option key={library.id} value={library.id}>
                            {library.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </DisabledHint>
                </div>
                <div className="mt-6">
                  <RuleNodeEditor
                    node={rule}
                    path={[]}
                    values={filters.data ?? null}
                    unavailableReason={
                      !libraryId
                        ? 'Select a library'
                        : filters.isPending
                          ? 'Loading choices'
                          : filters.isError
                            ? 'Could not load choices from this library'
                            : undefined
                    }
                    update={(path, next) => setRule((current) => replaceRule(current, path, next))}
                    remove={(path) => setRule((current) => removeRule(current, path))}
                  />
                </div>
                <div className="mt-6 space-y-4">
                  <label className="flex items-center gap-2 text-sm text-zinc-300">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(event) => setEnabled(event.target.checked)}
                    />
                    Enabled
                  </label>
                </div>
                <div className="mt-6 flex gap-3">
                  <label className="field">
                    Order by
                    <select
                      className="select"
                      value={orderField}
                      onChange={(event) => setOrderField(event.target.value as typeof orderField)}
                    >
                      <option value="title">Title</option>
                      <option value="author">Author</option>
                      <option value="series">Series</option>
                      <option value="publishedYear">Published year</option>
                      <option value="addedAt">Added date</option>
                    </select>
                  </label>
                  <label className="field">
                    Direction
                    <select
                      className="select"
                      value={orderDirection}
                      onChange={(event) =>
                        setOrderDirection(event.target.value as typeof orderDirection)
                      }
                    >
                      <option value="asc">Ascending</option>
                      <option value="desc">Descending</option>
                    </select>
                  </label>
                </div>
              </TabsContent>
              <TabsContent value="json">
                <RuleTextEditor
                  label="Collection rule JSON"
                  value={textValue}
                  schema={textSchema}
                  disabled={busy !== null}
                  onDirtyChange={setTextDirty}
                  onApply={(value) => {
                    setName(value.name);
                    setServerId(value.serverId);
                    setLibraryId(value.libraryId);
                    setRule(value.rule);
                    setOrderField(value.order.field);
                    setOrderDirection(value.order.direction);
                    setEnabled(value.enabled);
                    setScanMode(value.scanMode);
                    setScanIntervalMinutes(value.scanIntervalMinutes);
                    setError(null);
                    setPreview(null);
                    setSuccess(null);
                  }}
                />
              </TabsContent>
            </Tabs>
            <div className="mt-6 flex gap-3">
              <Button
                className="button-secondary"
                disabled={
                  !name.trim() ||
                  !serverId ||
                  !libraryId ||
                  busy !== null ||
                  textDirty ||
                  !filters.isSuccess ||
                  !smartRuleSchema.safeParse(rule).success
                }
                onClick={() => {
                  void runPreview();
                }}
              >
                {busy === 'preview' ? 'Previewing…' : 'Preview'}
              </Button>
              <Button
                className="button-primary"
                disabled={
                  !name.trim() ||
                  !serverId ||
                  !libraryId ||
                  busy !== null ||
                  textDirty ||
                  !filters.isSuccess ||
                  !smartRuleSchema.safeParse(rule).success
                }
                onClick={() => {
                  void save();
                }}
              >
                {busy === 'save' ? 'Saving…' : editingId ? 'Save changes' : 'Create collection'}
              </Button>
              <Button className="button-secondary" onClick={closeEditor}>
                Cancel
              </Button>
            </div>
            {preview && (
              <div className="mt-6 border-t border-zinc-800 pt-5">
                <strong>{preview.count} books match</strong>
                <div className="mt-3 grid gap-2 md:grid-cols-2">
                  {preview.items.map((item) => (
                    <div key={item.id} className="text-sm text-zinc-300">
                      {item.title}
                    </div>
                  ))}
                </div>
                <div className="mt-3 text-xs text-zinc-500">
                  Filter counts: {preview.leafCounts.join(', ')}
                </div>
              </div>
            )}
          </fieldset>
        </div>
      )}
    </section>
  );
}
