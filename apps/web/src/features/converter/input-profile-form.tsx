import { ConfigActions, useConfiguration } from '../../lib/configuration.js';
import { DeleteAction } from './delete-action.js';
import { inputPresets, describeCondition } from './presets.js';
import { Input } from '../../components/ui/input.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, responseError } from '../../lib/api.js';
import type { ConversionCondition } from '@abs-toolbox/automation/converter';
import type { InputProfileFormProps } from './types.js';

const initialCondition: ConversionCondition = {
  codecs: [],
  minBitrateKbps: null,
  maxBitrateKbps: null,
  channels: null,
};

export function InputProfileForm({ profiles, onSaved }: InputProfileFormProps) {
  const { isManaged } = useConfiguration();
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [codecMode, setCodecMode] = useState<'any' | 'include' | 'exclude'>('any');
  const [codecText, setCodecText] = useState('');
  const [name, setName] = useState('');
  const [condition, setCondition] = useState<ConversionCondition>(initialCondition);

  const save = useMutation({
    mutationFn: async () =>
      editingId
        ? api.updateConversionInputProfile({
            params: { id: editingId },
            body: { name, condition },
          })
        : api.createConversionInputProfile({ body: { name, condition } }),
    onSuccess: (result) => {
      if (result.status !== 200 && result.status !== 201) {
        return;
      }
      setEditingId(null);
      setShowCreate(false);
      setName('');
      setCodecMode('any');
      setCodecText('');
      setCondition(initialCondition);
      onSaved();
    },
  });

  function editProfile(profile: (typeof profiles)[number]) {
    save.reset();
    setEditingId(profile.id);
    setName(profile.name);
    setCondition(profile.condition);
    setCodecMode(
      profile.condition.excludedCodecs?.length
        ? 'exclude'
        : profile.condition.codecs.length
          ? 'include'
          : 'any',
    );
    setCodecText(
      (profile.condition.excludedCodecs?.length
        ? profile.condition.excludedCodecs
        : profile.condition.codecs
      ).join(', '),
    );
  }

  function cancelEdit() {
    setEditingId(null);
    setShowCreate(false);
    save.reset();
    setName('');
    setCondition(initialCondition);
    setCodecMode('any');
    setCodecText('');
  }

  return (
    <section className="panel space-y-5">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="mb-0">
            Input profiles{' '}
            <span className="ml-1 text-sm font-normal text-zinc-500">{profiles.length}</span>
          </h2>
          {!editingId && !showCreate && (
            <Button
              className="button-primary"
              onClick={() => {
                cancelEdit();
                setShowCreate(true);
              }}
            >
              Create input profile
            </Button>
          )}
        </div>
      </div>

      {profiles.length > 0 && (
        <div className="space-y-2">
          {profiles.map((profile) => (
            <div className="rounded-lg border border-zinc-800 px-4 py-3" key={profile.id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="font-medium">{profile.name}</div>
                <ConfigActions kind="conversionInputProfiles" id={profile.id} />
                <div className="flex shrink-0 items-center gap-1">
                  {' '}
                  <Button
                    className="button-secondary"
                    disabled={isManaged('conversionInputProfiles', profile.id)}
                    onClick={() => editProfile(profile)}
                  >
                    Edit
                  </Button>
                  <DeleteAction
                    disabled={isManaged('conversionInputProfiles', profile.id)}
                    name={profile.name}
                    description="Profiles used by rules must be removed from those rules first."
                    onDelete={() =>
                      api.deleteConversionInputProfile({ params: { id: profile.id } })
                    }
                    onDeleted={() => {
                      if (editingId === profile.id) cancelEdit();
                      onSaved();
                    }}
                  />
                </div>
              </div>
              <div className="mt-1 text-sm text-zinc-400">
                {describeCondition(profile.condition)}
              </div>
            </div>
          ))}
        </div>
      )}

      {!profiles.length && !showCreate && !editingId && (
        <p className="text-sm text-zinc-400">
          No input profiles yet. Add one from a preset or start from scratch.
        </p>
      )}
      {(editingId || showCreate) && (
        <div className="space-y-4 border-t border-zinc-800 pt-4">
          <h3 className="font-medium">
            {editingId ? 'Edit input profile' : 'Create input profile'}
          </h3>
          <label className="field">
            Preset
            <select
              className="select"
              value=""
              onChange={(event) => {
                const preset = inputPresets.find((entry) => entry.name === event.target.value);
                if (!preset) return;
                setName(preset.name);
                setCondition(preset.condition);
                setCodecMode(
                  preset.condition.excludedCodecs?.length
                    ? 'exclude'
                    : preset.condition.codecs.length
                      ? 'include'
                      : 'any',
                );
                setCodecText(
                  (preset.condition.excludedCodecs?.length
                    ? preset.condition.excludedCodecs
                    : preset.condition.codecs
                  ).join(', '),
                );
              }}
            >
              <option value="">Choose a preset…</option>
              {inputPresets.map((preset) => (
                <option key={preset.name} value={preset.name}>
                  {preset.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Profile name
            <Input
              placeholder="High bitrate stereo MP3"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="field">
            Codec matching
            <select
              className="select"
              value={codecMode}
              onChange={(event) => {
                const mode = event.target.value as typeof codecMode;
                setCodecMode(mode);
                setCodecText('');
                setCondition({ ...condition, codecs: [], excludedCodecs: [] });
              }}
            >
              <option value="any">Any codec</option>
              <option value="include">Only these codecs</option>
              <option value="exclude">All except these codecs</option>
            </select>
          </label>
          {codecMode !== 'any' && (
            <label className="field">
              {codecMode === 'exclude' ? 'Excluded codecs' : 'Source codecs'}
              <Input
                placeholder="mp3, aac"
                value={codecText}
                onChange={(event) => {
                  setCodecText(event.target.value);
                  const codecs = [
                    ...new Set(
                      event.target.value
                        .split(',')
                        .map((value) => value.trim().toLowerCase())
                        .filter(Boolean),
                    ),
                  ];
                  setCondition({
                    ...condition,
                    codecs: codecMode === 'include' ? codecs : [],
                    excludedCodecs: codecMode === 'exclude' ? codecs : [],
                  });
                }}
              />
            </label>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="field">
              Minimum bitrate, kbps
              <Input
                type="number"
                min="0"
                placeholder="Any"
                value={condition.minBitrateKbps ?? ''}
                onChange={(event) =>
                  setCondition({
                    ...condition,
                    minBitrateKbps: event.target.value ? Number(event.target.value) : null,
                  })
                }
              />
            </label>
            <label className="field">
              Maximum bitrate, kbps
              <Input
                type="number"
                min="0"
                placeholder="Any"
                value={condition.maxBitrateKbps ?? ''}
                onChange={(event) =>
                  setCondition({
                    ...condition,
                    maxBitrateKbps: event.target.value ? Number(event.target.value) : null,
                  })
                }
              />
            </label>
          </div>
          <label className="field">
            Source channels
            <select
              className="select"
              value={condition.channels ?? ''}
              onChange={(event) =>
                setCondition({
                  ...condition,
                  channels: event.target.value ? Number(event.target.value) : null,
                })
              }
            >
              <option value="">Any</option>
              <option value="1">Mono</option>
              <option value="2">Stereo</option>
            </select>
          </label>
          <div className="flex gap-3">
            <Button
              className="button-primary"
              disabled={
                !name.trim() ||
                (codecMode !== 'any' && !codecText.split(',').some((value) => value.trim())) ||
                save.isPending ||
                (condition.minBitrateKbps !== null &&
                  condition.maxBitrateKbps !== null &&
                  condition.minBitrateKbps > condition.maxBitrateKbps)
              }
              onClick={() => save.mutate()}
            >
              {save.isPending ? 'Saving…' : editingId ? 'Save changes' : 'Create input profile'}
            </Button>
            {(editingId || showCreate) && (
              <Button className="button-secondary" disabled={save.isPending} onClick={cancelEdit}>
                Cancel
              </Button>
            )}
          </div>
          {(save.data?.status === 422 || save.data?.status === 404) && (
            <p className="text-sm text-red-400">{responseError(save.data.body)}</p>
          )}
          {save.error && <p className="text-sm text-red-400">{save.error.message}</p>}
        </div>
      )}
    </section>
  );
}
