import { ConfigActions, useConfiguration } from '../../lib/configuration.js';
import {
  notificationEvent,
  notificationEventDefinitions,
  notificationSampleContext,
} from '@abs-toolbox/contracts/notifications';
import { DeleteAction } from '../converter/delete-action.js';
import { LiquidEditor } from './liquid-editor.js';
import { z } from 'zod';
import { RuleTextEditor } from '../../components/ui/rule-text-editor.js';
import { Input } from '../../components/ui/input.js';
import { setContextValue, getContextValue } from './template-variables.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, responseError } from '../../lib/api.js';
import {
  notificationPreviewSchema,
  notificationTemplateInputSchema,
} from '@abs-toolbox/contracts/api';
import { notificationPresets } from './presets.js';
import type { TemplateEditorProps } from './types.js';

export function TemplateEditor({ templates, onSaved }: TemplateEditorProps) {
  const { isManaged } = useConfiguration();
  const [previewContext, setPreviewContext] = useState<Record<string, unknown>>(
    notificationSampleContext('abs.user.playback.started'),
  );
  const [eventType, setEventType] = useState('abs.user.playback.started');
  const definition = notificationEvent(eventType);
  const templateVariables = definition?.variables ?? [];
  const previewVariables = templateVariables.filter(
    (entry) =>
      !(
        eventType.startsWith('abs.socket.') &&
        (entry.path === 'payloadJson' || entry.path.startsWith('payload.'))
      ),
  );
  const [dirtyJson, setDirtyJson] = useState<Record<string, boolean>>({});
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const save = useMutation({
    mutationFn: async () =>
      editingId
        ? api.updateNotificationTemplate({
            params: { id: editingId },
            body: notificationTemplateInputSchema.parse({ name, title, body, eventType }),
          })
        : api.createNotificationTemplate({
            body: notificationTemplateInputSchema.parse({ name, title, body, eventType }),
          }),
    onSuccess: (result) => {
      if (result.status !== 200 && result.status !== 201) {
        return;
      }
      setName('');
      setTitle('');
      setBody('');
      setEditingId(null);
      setShowCreateForm(false);
      onSaved();
    },
  });

  const preview = useMutation({
    mutationFn: async () =>
      notificationPreviewSchema.parse(
        (
          await api.previewNotification({
            body: {
              title,
              body,
              eventType: notificationTemplateInputSchema.shape.eventType.parse(eventType),
              context: previewContext,
            },
          })
        ).body,
      ),
  });

  function applyPreset(id: string) {
    const preset = notificationPresets.find((entry) => entry.id === id);
    if (!preset) {
      return;
    }

    setDirtyJson({});
    preview.reset();
    save.reset();
    setEventType(preset.eventType);
    setPreviewContext(notificationSampleContext(preset.eventType));
    setName(preset.label);
    setTitle(preset.title);
    setBody(preset.body);
  }

  function editTemplate(template: TemplateEditorProps['templates'][number]) {
    setDirtyJson({});
    save.reset();
    setEditingId(template.id);
    setEventType(template.eventType);
    setPreviewContext(notificationSampleContext(template.eventType));
    setShowCreateForm(false);
    setName(template.name);
    setTitle(template.title);
    setBody(template.body);
    preview.reset();
  }

  function cancelEdit() {
    setDirtyJson({});
    save.reset();
    preview.reset();
    setEditingId(null);
    setShowCreateForm(false);
    setName('');
    setTitle('');
    setBody('');
  }

  return (
    <section className="panel space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="mb-0">Templates</h2>
        {!editingId && !showCreateForm && (
          <Button
            className="button-primary"
            onClick={() => {
              cancelEdit();
              setShowCreateForm(true);
            }}
          >
            Create template
          </Button>
        )}
      </div>

      {templates.map((template) => (
        <div className="rounded-lg border border-zinc-800 px-4 py-3" key={template.id}>
          <div className="font-medium">{template.name}</div>
          <ConfigActions kind="notificationTemplates" id={template.id} />
          <div className="mt-1 text-xs text-zinc-400">
            {notificationEvent(template.eventType)?.label ?? template.eventType}
          </div>
          <div className="mt-1 truncate text-sm text-zinc-400">{template.title}</div>
          <div className="mt-3 flex items-center gap-2">
            <Button
              className="button-secondary"
              disabled={isManaged('notificationTemplates', template.id)}
              onClick={() => editTemplate(template)}
            >
              Edit
            </Button>
            <DeleteAction
              disabled={isManaged('notificationTemplates', template.id)}
              name={template.name}
              description="This deletes the template. Templates used by rules must be removed from those rules first."
              onDelete={() => api.deleteNotificationTemplate({ params: { id: template.id } })}
              onDeleted={() => {
                if (editingId === template.id) cancelEdit();
                onSaved();
              }}
            />
          </div>
        </div>
      ))}

      {(editingId || showCreateForm) && (
        <div className="space-y-4 border-t border-zinc-800 pt-5">
          <h3 className="font-medium">{editingId ? 'Edit template' : 'Create template'}</h3>
          <label className="field">
            Event
            <select
              className="select"
              value={eventType}
              onChange={(event) => {
                setDirtyJson({});
                setEventType(event.target.value);
                setPreviewContext(notificationSampleContext(event.target.value));
                setTitle('');
                setBody('');
                preview.reset();
                save.reset();
              }}
            >
              {!definition && <option value="">Select event</option>}
              {definition &&
                !notificationEventDefinitions.some((event) => event.eventType === eventType) &&
                eventType !== 'abs.socket.custom_event' && (
                  <option value={eventType}>{definition.label}</option>
                )}
              <optgroup label="Detected activity & Toolbox">
                {notificationEventDefinitions
                  .filter((event) => !event.eventType.startsWith('abs.socket.'))
                  .map((event) => (
                    <option key={event.eventType} value={event.eventType}>
                      {event.label}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Raw ABS WebSocket messages">
                {notificationEventDefinitions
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
            !notificationEventDefinitions.some((event) => event.eventType === eventType) && (
              <label className="field">
                WebSocket event name
                <input
                  value={eventType.slice('abs.socket.'.length)}
                  onChange={(event) => {
                    setEventType(`abs.socket.${event.target.value}`);
                    setPreviewContext(
                      notificationSampleContext(`abs.socket.${event.target.value}`),
                    );
                    setTitle('');
                    setBody('');
                    preview.reset();
                  }}
                />
              </label>
            )}
          {notificationPresets.some((preset) => preset.eventType === eventType) && (
            <label className="field">
              Start from a preset
              <select
                className="select"
                key={eventType}
                defaultValue=""
                onChange={(event) => applyPreset(event.target.value)}
              >
                <option value="">Choose preset</option>
                {notificationPresets
                  .filter((preset) => preset.eventType === eventType)
                  .map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label className="field">
            Name
            <Input value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <LiquidEditor
            variables={templateVariables}
            label="Title"
            value={title}
            onChange={(value) => {
              setTitle(value);
              preview.reset();
            }}
          />
          <LiquidEditor
            variables={templateVariables}
            label="Body"
            value={body}
            multiline
            onChange={(value) => {
              setBody(value);
              preview.reset();
            }}
          />
          <details className="rounded-md border border-zinc-800 p-3">
            <summary className="text-sm font-medium">Variables &amp; preview values</summary>
            <p className="my-3 text-xs text-zinc-400">
              Preview values are examples. Optional values can be cleared to test a condition. Press
              Ctrl+Space in the editor for completion.
            </p>
            <div className="max-h-80 space-y-3 overflow-auto pr-1">
              {previewVariables.map((entry) => (
                <label key={entry.path} className="field">
                  <span className="flex flex-wrap items-baseline justify-between gap-1">
                    <code className="text-xs">{entry.path}</code>
                    <span className="text-xs font-normal text-zinc-500">
                      {entry.optional ? 'Optional' : entry.label}
                    </span>
                  </span>
                  {entry.format === 'json' ? (
                    <RuleTextEditor
                      key={`${eventType}:${entry.path}`}
                      label={`${entry.path} preview JSON`}
                      value={getContextValue(previewContext, entry.path)}
                      schema={z.unknown()}
                      onApply={(value) => {
                        setPreviewContext(setContextValue(previewContext, entry.path, value));
                        preview.reset();
                      }}
                      onDirtyChange={(dirty) => {
                        setDirtyJson((current) => ({ ...current, [entry.path]: dirty }));
                        preview.reset();
                      }}
                    />
                  ) : typeof entry.example === 'boolean' ? (
                    <select
                      className="select"
                      value={String(getContextValue(previewContext, entry.path) ?? '')}
                      onChange={(event) => {
                        setPreviewContext(
                          setContextValue(
                            previewContext,
                            entry.path,
                            event.target.value === '' ? null : event.target.value === 'true',
                          ),
                        );
                        preview.reset();
                      }}
                    >
                      <option value="true">True</option>
                      <option value="false">False</option>
                      <option value="">Absent</option>
                    </select>
                  ) : (
                    <Input
                      type={typeof entry.example === 'number' ? 'number' : 'text'}
                      value={String(getContextValue(previewContext, entry.path) ?? '')}
                      onChange={(event) => {
                        setPreviewContext(
                          setContextValue(
                            previewContext,
                            entry.path,
                            event.target.value === ''
                              ? null
                              : typeof entry.example === 'number'
                                ? Number(event.target.value)
                                : event.target.value,
                          ),
                        );
                        preview.reset();
                      }}
                    />
                  )}
                </label>
              ))}
            </div>
            <Button
              className="button-secondary mt-3"
              onClick={() => {
                setDirtyJson({});
                setPreviewContext(notificationSampleContext(eventType));
                preview.reset();
              }}
            >
              Reset examples
            </Button>
          </details>
          <div className="flex flex-wrap gap-2">
            <Button
              className="button-secondary"
              disabled={
                !definition ||
                !title ||
                !body ||
                preview.isPending ||
                Object.values(dirtyJson).some(Boolean)
              }
              onClick={() => preview.mutate()}
            >
              {preview.isPending ? 'Previewing…' : 'Preview'}
            </Button>
            <Button
              className="button-primary"
              disabled={!definition || !name || !title || !body || save.isPending}
              onClick={() => save.mutate()}
            >
              {save.isPending ? 'Saving…' : editingId ? 'Save changes' : 'Create template'}
            </Button>
            <Button className="button-secondary" disabled={save.isPending} onClick={cancelEdit}>
              Cancel
            </Button>
          </div>
          {preview.data && (
            <div className="rounded-lg border border-zinc-700 bg-zinc-950 p-4 text-sm">
              <div className="font-medium">{preview.data.title}</div>
              <div className="mt-2 whitespace-pre-wrap text-zinc-300">{preview.data.body}</div>
            </div>
          )}
          {(save.data?.status === 422 || save.data?.status === 404) && (
            <p className="text-sm text-red-400">{responseError(save.data.body)}</p>
          )}
          {save.error && <p className="text-sm text-red-400">{save.error.message}</p>}
          {preview.error && <p className="text-sm text-red-400">{preview.error.message}</p>}
        </div>
      )}
    </section>
  );
}
