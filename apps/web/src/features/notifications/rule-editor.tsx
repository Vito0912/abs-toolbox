import { ConfigActions, useConfiguration } from '../../lib/configuration.js';
import {
  notificationEvent,
  notificationEventDefinitions,
} from '@abs-toolbox/contracts/notifications';
import { validateNotificationCondition } from '@abs-toolbox/automation/notifications';
import { DisabledHint } from '../../components/ui/disabled-hint.js';
import { DeleteAction } from '../converter/delete-action.js';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../components/ui/tabs.js';
import { RuleTextEditor } from '../../components/ui/rule-text-editor.js';
import { StatusMessage } from '../../components/ui/state.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import {
  absUserSchema,
  libraryResponseSchema,
  notificationActionSchema,
  notificationRuleSchema,
  notificationAutomationInputSchema,
} from '@abs-toolbox/contracts/api';
import { notificationConditionSchema } from '@abs-toolbox/automation/notifications';
import { api, responseError } from '../../lib/api.js';
import { ConditionEditor } from './condition-editor.js';
import { removeCondition, replaceCondition } from './condition-tree.js';
const notificationEvents = notificationEventDefinitions;
import type { NotificationCondition, Rule, RuleEditorProps } from './types.js';

const initialEventType = notificationEvents[0]?.eventType ?? 'abs.library.item.added';

function initialCondition(): NotificationCondition {
  return { type: 'group', operator: 'and', children: [] };
}
function hasFilter(node: NotificationCondition, field: string): boolean {
  return node.type === 'predicate'
    ? node.predicate.field === field
    : node.children.some((child) => hasFilter(child, field));
}

export function RuleEditor({ rules, channels, templates, servers, onSaved }: RuleEditorProps) {
  const { isManaged } = useConfiguration();
  const [showEditor, setShowEditor] = useState(false);
  const [textDirty, setTextDirty] = useState(false);
  const [editorMode, setEditorMode] = useState('visual');
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loadingRuleId, setLoadingRuleId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [eventType, setEventType] = useState(initialEventType);
  const [serverId, setServerId] = useState('');
  const definition = notificationEvent(eventType);
  const matchingTemplates = templates.filter((template) => template.eventType === eventType);
  const [condition, setCondition] = useState<NotificationCondition>(() => initialCondition());
  const [channelId, setChannelId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [editError, setEditError] = useState<string | null>(null);

  const lookupServerId = servers.some((server) => server.id === serverId) ? serverId : null;
  const libraries = useQuery({
    queryKey: ['server-libraries', lookupServerId],
    enabled: !!lookupServerId && hasFilter(condition, 'libraryId'),
    queryFn: async () =>
      z
        .array(libraryResponseSchema)
        .parse((await api.serverLibraries({ params: { id: lookupServerId ?? '' } })).body),
  });
  const users = useQuery({
    queryKey: ['server-users', lookupServerId],
    enabled: !!lookupServerId && hasFilter(condition, 'userId'),
    queryFn: async () =>
      z
        .array(absUserSchema)
        .parse((await api.serverUsers({ params: { id: lookupServerId ?? '' } })).body),
  });

  function resetForm() {
    setShowEditor(false);
    setTextDirty(false);
    setEditorMode('visual');
    setEditingId(null);
    setName('');
    setEventType(initialEventType);
    setServerId('');
    setCondition(initialCondition());
    setChannelId('');
    setTemplateId('');
    setEnabled(true);
    setEditError(null);
  }

  async function editRule(rule: Rule) {
    setTextDirty(false);
    setEditorMode('visual');
    setSavedMessage(null);
    setLoadingRuleId(rule.id);
    setEditError(null);

    try {
      const response = await api.notificationActions({ params: { ruleId: rule.id } });
      const actions = z.array(notificationActionSchema).parse(response.body);
      const primaryAction = actions.find((action) => action.position === 0);
      if (!primaryAction) {
        throw new Error('This rule has no primary delivery action');
      }

      setShowEditor(true);
      setEditingId(rule.id);
      setName(rule.name);
      setEventType(rule.eventType);
      setServerId(rule.serverId);
      setCondition(notificationConditionSchema.parse(rule.condition));
      setChannelId(primaryAction.channelId);
      setTemplateId(primaryAction.templateId);
      setEnabled(rule.enabled);
    } catch (error) {
      setEditError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoadingRuleId(null);
    }
  }

  const save = useMutation({
    mutationFn: async () => {
      const body = notificationAutomationInputSchema.parse({
        name: name.trim(),
        eventType,
        serverId,
        condition: validateNotificationCondition(condition, eventType),
        enabled,
        channelId,
        templateId,
      });
      const response = editingId
        ? await api.updateNotificationAutomation({ params: { id: editingId }, body })
        : await api.createNotificationAutomation({ body });
      if (response.status !== (editingId ? 200 : 201)) {
        const failure = z.object({ error: z.string() }).safeParse(response.body);
        throw new Error(failure.success ? failure.data.error : 'Could not save notification rule');
      }

      return notificationRuleSchema.parse(response.body);
    },
    onSuccess: () => {
      resetForm();
      onSaved();
      setSavedMessage('Rule saved.');
    },
  });

  const toggleRule = useMutation({
    mutationFn: async (input: { id: string; enabled: boolean }) => {
      const response = await api.setNotificationRuleEnabled({
        params: { id: input.id },
        body: { enabled: input.enabled },
      });
      if (response.status !== 200) {
        throw new Error(responseError(response.body));
      }
    },
    onSuccess: onSaved,
  });

  function choicesValid(node: NotificationCondition): boolean {
    if (node.type === 'group') return node.children.every(choicesValid);
    const { field, value } = node.predicate;
    if (field === 'libraryId')
      return (
        !!lookupServerId &&
        libraries.isSuccess &&
        libraries.data.some((library) => library.id === value)
      );
    if (field === 'userId')
      return (
        !!lookupServerId && users.isSuccess && users.data.some((user) => user.userId === value)
      );
    return value.length > 0;
  }
  const parsedCondition = (() => {
    try {
      validateNotificationCondition(condition, eventType);
      return true;
    } catch {
      return false;
    }
  })();
  const conditionValid = parsedCondition && choicesValid(condition);
  const textSchema = notificationAutomationInputSchema
    .extend({
      name: z.string().trim().min(1),
      condition: notificationConditionSchema,
    })
    .strict()
    .superRefine((value, context) => {
      if (!servers.some((server) => server.id === value.serverId))
        context.addIssue({
          code: 'custom',
          path: ['serverId'],
          message: 'Select an available server',
        });
      try {
        validateNotificationCondition(value.condition, value.eventType);
      } catch (error) {
        context.addIssue({
          code: 'custom',
          path: ['condition'],
          message: error instanceof Error ? error.message : 'Invalid filters',
        });
      }
      if (!channels.some((channel) => channel.id === value.channelId))
        context.addIssue({ code: 'custom', path: ['channelId'], message: 'Channel not found' });
      if (
        !templates.some(
          (template) => template.id === value.templateId && template.eventType === value.eventType,
        )
      )
        context.addIssue({
          code: 'custom',
          path: ['templateId'],
          message: 'Choose a template for this event',
        });
    });

  return (
    <section className="panel space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="mb-1">Notification rules</h2>
        {!showEditor && (
          <Button
            className="button-primary"
            disabled={loadingRuleId !== null}
            onClick={() => {
              resetForm();
              save.reset();
              setSavedMessage(null);
              setShowEditor(true);
            }}
          >
            Create rule
          </Button>
        )}
      </div>

      {savedMessage && <StatusMessage tone="success">{savedMessage}</StatusMessage>}
      {rules.length === 0 && <p className="text-sm text-zinc-400">No notification rules yet.</p>}
      {rules.map((rule) => (
        <div
          className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-zinc-800 px-4 py-3"
          key={rule.id}
        >
          <div>
            <div className="font-medium">{rule.name}</div>
            <ConfigActions kind="notificationRules" id={rule.id} />
            <div className="mt-1 text-sm text-zinc-400">
              {notificationEvents.find((preset) => preset.eventType === rule.eventType)?.label ??
                rule.eventType}{' '}
              · {servers.find((server) => server.id === rule.serverId)?.name ?? 'Select a server'} ·{' '}
              {rule.enabled ? 'Enabled' : 'Disabled'}
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              className="button-secondary"
              disabled={loadingRuleId !== null || isManaged('notificationRules', rule.id)}
              onClick={() => void editRule(rule)}
            >
              {loadingRuleId === rule.id ? 'Loading…' : 'Edit'}
            </Button>
            <DeleteAction
              disabled={isManaged('notificationRules', rule.id)}
              name={rule.name}
              description="This deletes the rule, its delivery actions and history."
              onDelete={() => api.deleteNotificationRule({ params: { id: rule.id } })}
              onDeleted={() => {
                if (editingId === rule.id) resetForm();
                onSaved();
              }}
            />
            <Button
              className="button-secondary"
              disabled={toggleRule.isPending || isManaged('notificationRules', rule.id)}
              onClick={() => toggleRule.mutate({ id: rule.id, enabled: !rule.enabled })}
            >
              {rule.enabled ? 'Disable' : 'Enable'}
            </Button>
          </div>
        </div>
      ))}
      {toggleRule.error && <p className="text-sm text-red-400">{toggleRule.error.message}</p>}
      {editError && <p className="text-sm text-red-400">{editError}</p>}

      {showEditor && (
        <div className="space-y-4 border-t border-zinc-800 pt-5">
          <h3 className="font-medium">{editingId ? 'Edit rule' : 'Create rule'}</h3>
          <Tabs
            value={editorMode}
            onValueChange={(mode) => {
              setEditorMode(mode);
              setTextDirty(false);
            }}
          >
            <TabsList aria-label="Notification rule editor mode">
              <TabsTrigger value="visual">Visual</TabsTrigger>
              <TabsTrigger value="json">JSON</TabsTrigger>
            </TabsList>
            <TabsContent value="visual" className="space-y-4">
              <label className="field">
                Rule name
                <input
                  placeholder="Family book finishes"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="field">
                  Event
                  <select
                    className="select"
                    value={eventType}
                    onChange={(event) => {
                      setEventType(event.target.value);
                      setCondition(initialCondition());
                      setTemplateId('');
                      save.reset();
                    }}
                  >
                    {!notificationEvents.some((event) => event.eventType === eventType) &&
                      eventType !== 'abs.socket.custom_event' && (
                        <option value={eventType}>{eventType || 'Select an event'}</option>
                      )}
                    <optgroup label="Detected activity & Toolbox">
                      {notificationEvents
                        .filter((event) => !event.eventType.startsWith('abs.socket.'))
                        .map((event) => (
                          <option key={event.eventType} value={event.eventType}>
                            {event.label}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="Raw ABS WebSocket messages">
                      {notificationEvents
                        .filter((event) => event.eventType.startsWith('abs.socket.'))
                        .map((event) => (
                          <option key={event.eventType} value={event.eventType}>
                            {event.label}
                          </option>
                        ))}
                    </optgroup>
                    <option value="abs.socket.custom_event">Custom WebSocket event</option>
                  </select>
                </label>
                {eventType.startsWith('abs.socket.') &&
                  !notificationEvents.some((event) => event.eventType === eventType) &&
                  eventType !== 'abs.socket.custom_event' && (
                    <label className="field">
                      WebSocket event name
                      <input
                        value={eventType.slice('abs.socket.'.length)}
                        onChange={(event) => {
                          setEventType(`abs.socket.${event.target.value}`);
                          setCondition(initialCondition());
                          setTemplateId('');
                        }}
                      />
                    </label>
                  )}
                <DisabledHint
                  reason={
                    servers.length === 0 ? 'Add a server in Management → Servers first.' : undefined
                  }
                >
                  <label className="field">
                    Server
                    <select
                      className="select"
                      value={serverId}
                      disabled={servers.length === 0}
                      onChange={(event) => {
                        setServerId(event.target.value);
                        setCondition(initialCondition());
                        save.reset();
                      }}
                    >
                      <option value="">Select server</option>
                      {servers.map((server) => (
                        <option key={server.id} value={server.id}>
                          {server.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </DisabledHint>
              </div>
              {definition && definition.filters.length > 0 && (
                <div>
                  <h4 className="mb-2 text-sm font-medium">Filters</h4>
                  <ConditionEditor
                    node={condition}
                    path={[]}
                    removable={false}
                    allowedFields={definition.filters}
                    variables={definition.variables}
                    libraries={(lookupServerId ? (libraries.data ?? []) : []).map((library) => ({
                      value: library.id,
                      label: library.name,
                    }))}
                    users={(lookupServerId ? (users.data ?? []) : []).map((user) => ({
                      value: user.userId,
                      label: user.username,
                    }))}
                    libraryReason={
                      !lookupServerId
                        ? 'Select a server to choose a library.'
                        : libraries.isPending
                          ? 'Loading libraries…'
                          : libraries.isError
                            ? 'Could not load libraries from the selected server.'
                            : libraries.data?.length === 0
                              ? 'The selected server has no libraries.'
                              : undefined
                    }
                    userReason={
                      !lookupServerId
                        ? 'Select a server to choose a user.'
                        : users.isPending
                          ? 'Loading users…'
                          : users.isError
                            ? 'Could not load users from the selected server.'
                            : users.data?.length === 0
                              ? 'The selected server has no users.'
                              : undefined
                    }
                    retryLibraries={
                      libraries.isError && !!lookupServerId
                        ? () => {
                            void libraries.refetch();
                          }
                        : undefined
                    }
                    retryUsers={
                      users.isError && !!lookupServerId
                        ? () => {
                            void users.refetch();
                          }
                        : undefined
                    }
                    onUpdate={(path, next) =>
                      setCondition((current) => replaceCondition(current, path, next))
                    }
                    onRemove={(path) => setCondition((current) => removeCondition(current, path))}
                  />
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="field">
                  Send to channel
                  <select
                    className="select"
                    value={channelId}
                    onChange={(event) => setChannelId(event.target.value)}
                  >
                    <option value="">Choose channel</option>
                    {channelId && !channels.some((channel) => channel.id === channelId) && (
                      <option value={channelId}>Unavailable channel</option>
                    )}
                    {channels.map((channel) => (
                      <option key={channel.id} value={channel.id}>
                        {channel.name}
                      </option>
                    ))}
                  </select>
                </label>
                <DisabledHint
                  reason={
                    matchingTemplates.length === 0
                      ? `Create a template for ${definition?.label ?? 'this event'} in Templates first.`
                      : undefined
                  }
                >
                  <label className="field">
                    Use template
                    <select
                      className="select"
                      value={templateId}
                      disabled={matchingTemplates.length === 0}
                      onChange={(event) => setTemplateId(event.target.value)}
                    >
                      <option value="">Choose template</option>
                      {templateId &&
                        !matchingTemplates.some((template) => template.id === templateId) && (
                          <option value={templateId}>Unavailable template</option>
                        )}
                      {matchingTemplates.map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </DisabledHint>
              </div>
              <label className="flex items-center gap-2 text-sm text-zinc-300">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(event) => setEnabled(event.target.checked)}
                />
                Rule enabled
              </label>
            </TabsContent>
            <TabsContent value="json">
              <RuleTextEditor
                label="Notification rule JSON"
                value={{ name, eventType, serverId, condition, enabled, channelId, templateId }}
                schema={textSchema}
                disabled={save.isPending}
                onDirtyChange={setTextDirty}
                onApply={(value) => {
                  setName(value.name);
                  setEventType(value.eventType);
                  setServerId(value.serverId);
                  setCondition(value.condition);
                  setEnabled(value.enabled);
                  setChannelId(value.channelId);
                  setTemplateId(value.templateId);
                  setEditError(null);
                  setSavedMessage(null);
                }}
              />
            </TabsContent>
          </Tabs>
          <div className="flex flex-wrap gap-3">
            <Button
              className="button-primary"
              disabled={
                !name.trim() ||
                !lookupServerId ||
                !matchingTemplates.some((template) => template.id === templateId) ||
                !channelId ||
                !templateId ||
                !conditionValid ||
                textDirty ||
                save.isPending
              }
              onClick={() => save.mutate()}
            >
              {save.isPending ? 'Saving…' : editingId ? 'Save rule' : 'Create notification rule'}
            </Button>
            <Button
              className="button-secondary"
              disabled={save.isPending}
              onClick={() => {
                resetForm();
                save.reset();
              }}
            >
              Cancel
            </Button>
          </div>
          {save.error && <p className="text-sm text-red-400">{save.error.message}</p>}
        </div>
      )}
    </section>
  );
}
