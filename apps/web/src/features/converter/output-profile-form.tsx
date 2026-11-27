import { ConfigActions, useConfiguration } from '../../lib/configuration.js';
import { rssEncodingOptionsSchema, rssContainerCompatible } from '@abs-toolbox/contracts/api';
import { DeleteAction } from './delete-action.js';
import { outputPresets } from './presets.js';
import { Input } from '../../components/ui/input.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, responseError } from '../../lib/api.js';
import type { OutputProfileFormProps } from './types.js';

export function OutputProfileForm({
  profiles,
  onSaved,
  rssOptions = false,
}: OutputProfileFormProps) {
  const { isManaged } = useConfiguration();
  const [rssEncoding, setRssEncoding] = useState<
    ReturnType<typeof rssEncodingOptionsSchema.parse> | undefined
  >();
  const encoding = rssEncoding ?? rssEncodingOptionsSchema.parse({});
  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [codec, setCodec] = useState<'aac' | 'opus' | 'copy'>('aac');
  const [bitrateKbps, setBitrateKbps] = useState(64);
  const [channels, setChannels] = useState<1 | 2>(2);
  const [embedMetadata, setEmbedMetadata] = useState(true);

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        name,
        codec,
        bitrateKbps,
        channels,
        embedMetadata,
        rssEncoding: rssOptions ? encoding : rssEncoding,
      };
      return editingId
        ? api.updateConversionProfile({ params: { id: editingId }, body })
        : api.createConversionProfile({ body });
    },
    onSuccess: (result) => {
      if (result.status !== 200 && result.status !== 201) {
        return;
      }
      setEditingId(null);
      setShowCreate(false);
      setName('');
      onSaved();
    },
  });

  function editProfile(profile: (typeof profiles)[number]) {
    save.reset();
    setEditingId(profile.id);
    setName(profile.name);
    setCodec(profile.codec);
    setBitrateKbps(profile.bitrateKbps);
    setChannels(profile.channels);
    setEmbedMetadata(profile.embedMetadata);
    setRssEncoding(profile.rssEncoding);
  }

  function cancelEdit() {
    setEditingId(null);
    setRssEncoding(undefined);
    setShowCreate(false);
    save.reset();
    setName('');
    setCodec('aac');
    setBitrateKbps(64);
    setChannels(2);
    setEmbedMetadata(true);
  }

  return (
    <section className="panel space-y-5">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="mb-0">
            Output profiles{' '}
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
              Create output profile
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
                <ConfigActions kind="conversionProfiles" id={profile.id} />
                <div className="flex shrink-0 items-center gap-1">
                  {' '}
                  <Button
                    className="button-secondary"
                    disabled={save.isPending || isManaged('conversionProfiles', profile.id)}
                    onClick={() => editProfile(profile)}
                  >
                    Edit
                  </Button>
                  <DeleteAction
                    disabled={isManaged('conversionProfiles', profile.id)}
                    name={profile.name}
                    description="Deletes this output profile and its run history, and cancels its queued conversions. Audio files are kept. Profiles used by rules must be removed from those rules first."
                    onDelete={() => api.deleteConversionProfile({ params: { id: profile.id } })}
                    onDeleted={() => {
                      if (editingId === profile.id) cancelEdit();
                      onSaved();
                    }}
                  />
                </div>
              </div>
              <div className="mt-1 text-sm text-zinc-400">
                {profile.codec === 'copy'
                  ? 'Keep source audio'
                  : `${profile.codec.toUpperCase()} · ${profile.bitrateKbps} kbps · ${profile.channels === 1 ? 'Mono' : 'Stereo'}`}
                {profile.embedMetadata ? ' · Metadata embedding' : ''}
              </div>
            </div>
          ))}
        </div>
      )}

      {!profiles.length && !showCreate && !editingId && (
        <p className="text-sm text-zinc-400">
          No output profiles yet. Add one from a preset or start from scratch.
        </p>
      )}
      {(editingId || showCreate) && (
        <div className="space-y-4 border-t border-zinc-800 pt-4">
          <h3 className="font-medium">
            {editingId ? 'Edit output profile' : 'Create output profile'}
          </h3>
          <label className="field">
            Preset
            <select
              className="select"
              value=""
              onChange={(event) => {
                const preset = outputPresets.find((entry) => entry.name === event.target.value);
                if (!preset) return;
                setName(preset.name);
                setCodec(preset.codec);
                setBitrateKbps(preset.bitrateKbps);
                setChannels(preset.channels);
                setEmbedMetadata(preset.embedMetadata);
              }}
            >
              <option value="">Choose a preset…</option>
              {outputPresets.map((preset) => (
                <option key={preset.name} value={preset.name}>
                  {preset.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Profile name
            <Input
              placeholder="AAC stereo 64 kbps"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="field">
              Codec
              <select
                className="select"
                value={codec}
                onChange={(event) => {
                  const nextCodec = event.target.value as typeof codec;
                  setCodec(nextCodec);
                  setRssEncoding({
                    ...encoding,
                    container: rssContainerCompatible(nextCodec, encoding.container)
                      ? encoding.container
                      : 'm4b',
                  });
                }}
              >
                <option value="aac">AAC</option>
                <option value="opus">Opus</option>
                <option value="copy">Copy</option>
              </select>
            </label>
            {codec !== 'copy' && (
              <label className="field">
                Bitrate, kbps
                <Input
                  type="number"
                  min="8"
                  max="512"
                  value={bitrateKbps}
                  onChange={(event) => setBitrateKbps(Number(event.target.value))}
                />
              </label>
            )}
          </div>
          {codec !== 'copy' && (
            <label className="field">
              Channels
              <select
                className="select"
                value={channels}
                onChange={(event) => setChannels(Number(event.target.value) as 1 | 2)}
              >
                <option value="1">Mono</option>
                <option value="2">Stereo</option>
              </select>
            </label>
          )}
          {rssOptions && (
            <>
              <label className="field">
                Container
                <select
                  className="select"
                  value={encoding.container}
                  disabled={save.isPending}
                  onChange={(event) =>
                    setRssEncoding({
                      ...encoding,
                      container: event.target.value as typeof encoding.container,
                    })
                  }
                >
                  {(['auto', 'm4b', 'm4a', 'ogg', 'webm', 'matroska', 'adts'] as const)
                    .filter((container) => rssContainerCompatible(codec, container))
                    .map((container) => (
                      <option key={container} value={container}>
                        {
                          {
                            auto: 'Automatic',
                            m4b: 'M4B',
                            m4a: 'M4A / MP4',
                            ogg: 'Ogg',
                            webm: 'WebM',
                            matroska: 'Matroska (MKA)',
                            adts: 'ADTS (AAC)',
                          }[container]
                        }
                      </option>
                    ))}
                </select>
              </label>
              {codec === 'opus' && (
                <>
                  <label className="field">
                    Opus frame duration
                    <select
                      className="select"
                      value={encoding.frameDurationMs}
                      disabled={save.isPending}
                      onChange={(event) =>
                        setRssEncoding({
                          ...encoding,
                          frameDurationMs: rssEncodingOptionsSchema.shape.frameDurationMs.parse(
                            Number(event.target.value),
                          ),
                        })
                      }
                    >
                      {[2.5, 5, 10, 20, 40, 60, 80, 100, 120].map((duration) => (
                        <option key={duration} value={duration}>
                          {duration} ms
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-3 text-sm text-zinc-300">
                    <input
                      type="checkbox"
                      checked={encoding.vbr}
                      disabled={save.isPending}
                      onChange={(event) =>
                        setRssEncoding({ ...encoding, vbr: event.target.checked })
                      }
                    />
                    Enable VBR
                  </label>
                </>
              )}
            </>
          )}
          <label className="flex items-center gap-3 text-sm text-zinc-300">
            <input
              type="checkbox"
              checked={embedMetadata}
              onChange={(event) => setEmbedMetadata(event.target.checked)}
            />
            {rssOptions ? 'Preserve source metadata' : 'Embed metadata after encoding'}
          </label>
          <div className="flex gap-3">
            <Button
              className="button-primary"
              disabled={
                !name.trim() ||
                (codec !== 'copy' && (bitrateKbps < 8 || bitrateKbps > 512)) ||
                (rssOptions && !rssContainerCompatible(codec, encoding.container)) ||
                save.isPending
              }
              onClick={() => save.mutate()}
            >
              {save.isPending ? 'Saving…' : editingId ? 'Save changes' : 'Create output profile'}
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
