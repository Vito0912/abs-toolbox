import { ConfigActions, useConfiguration } from '../../lib/configuration.js';
import { DisabledHint } from '../../components/ui/disabled-hint.js';
import { QueryStatus, StatusBadge } from '../../components/ui/state.js';
import { DeleteAction } from './delete-action.js';
import { describeCondition } from './presets.js';
import { Input } from '../../components/ui/input.js';
import { Button } from '../../components/ui/button.js';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api, responseError } from '../../lib/api.js';
import {
  conversionPolicySchema,
  conversionRuleSchema,
  libraryResponseSchema,
} from '@abs-toolbox/contracts/api';
import type { PolicyRuleEditorProps } from './types.js';

export function PolicyRuleEditor({
  servers,
  inputProfiles,
  outputProfiles,
  policies,
  onSaved,
}: PolicyRuleEditorProps) {
  const { isManaged } = useConfiguration();
  const client = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [showRuleCreate, setShowRuleCreate] = useState(false);
  const [name, setName] = useState('');
  const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null);
  const [serverId, setServerId] = useState('');
  const [libraryId, setLibraryId] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [maxParallel, setMaxParallel] = useState(4);
  const [startDelaySeconds, setStartDelaySeconds] = useState(60);
  const [dryRun, setDryRun] = useState(false);
  const [policyId, setPolicyId] = useState('');
  const [inputProfileIds, setInputProfileIds] = useState<string[]>([]);
  const [outputProfileId, setOutputProfileId] = useState('');
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [changingRuleId, setChangingRuleId] = useState<string | null>(null);

  const libraries = useQuery({
    queryKey: ['server-libraries', serverId],
    enabled: !!serverId,
    queryFn: async () =>
      z
        .array(libraryResponseSchema)
        .parse((await api.serverLibraries({ params: { id: serverId } })).body),
  });

  const rules = useQuery({
    queryKey: ['conversion-rules', policyId],
    enabled: !!policyId,
    queryFn: async () =>
      z
        .array(conversionRuleSchema)
        .parse((await api.conversionRules({ params: { policyId } })).body),
  });

  const createPolicy = useMutation({
    mutationFn: async () => {
      const body = {
        name,
        serverId: serverId || null,
        libraryId: libraryId || null,
        enabled,
        maxParallel,
        startDelaySeconds,
        dryRun,
      };

      return editingPolicyId
        ? api.updateConversionPolicy({ params: { id: editingPolicyId }, body })
        : api.createConversionPolicy({ body });
    },
    onSuccess: (result) => {
      if (result.status !== 200 && result.status !== 201) {
        return;
      }
      setPolicyId(conversionPolicySchema.parse(result.body).id);
      setEditingPolicyId(null);
      setShowCreate(false);
      setName('');
      onSaved();
    },
  });

  function editPolicy(policy: (typeof policies)[number]) {
    createPolicy.reset();
    setEditingPolicyId(policy.id);
    setPolicyId(policy.id);
    setShowRuleCreate(false);
    setInputProfileIds([]);
    setName(policy.name);
    setServerId(policy.serverId ?? '');
    setLibraryId(policy.libraryId ?? '');
    setEnabled(policy.enabled);
    setMaxParallel(policy.maxParallel);
    setStartDelaySeconds(policy.startDelaySeconds);
    setDryRun(policy.dryRun);
  }

  function cancelEdit() {
    setEditingPolicyId(null);
    setShowCreate(false);
    createPolicy.reset();
    setName('');
    setServerId('');
    setLibraryId('');
    setEnabled(true);
    setMaxParallel(4);
    setStartDelaySeconds(60);
    setDryRun(false);
  }

  const createRule = useMutation({
    mutationFn: async () => {
      const response = await api.createConversionRules({
        body: { policyId, inputProfileIds, profileId: outputProfileId },
      });
      if (response.status !== 201) throw new Error(responseError(response.body));
      return response.body;
    },
    onSuccess: async () => {
      setInputProfileIds([]);
      setShowRuleCreate(false);
      await client.invalidateQueries({ queryKey: ['conversion-rules', policyId] });
    },
  });

  async function changeRule(id: string, action: 'enable' | 'disable' | 'up' | 'down' | 'delete') {
    setRuleError(null);
    setChangingRuleId(id);

    try {
      const response =
        action === 'delete'
          ? await api.deleteConversionRule({ params: { id } })
          : action === 'up' || action === 'down'
            ? await api.moveConversionRule({ params: { id }, body: { direction: action } })
            : await api.setConversionRuleEnabled({
                params: { id },
                body: { enabled: action === 'enable' },
              });

      if (response.status === 404) {
        throw new Error(response.body.error);
      }

      await client.invalidateQueries({ queryKey: ['conversion-rules', policyId] });
    } catch (error) {
      setRuleError(error instanceof Error ? error.message : String(error));
    } finally {
      setChangingRuleId(null);
    }
  }

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(280px,0.85fr)_minmax(0,1.4fr)]">
      <section className="panel space-y-5">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="mb-0">Conversion policies</h2>
            {!editingPolicyId && !showCreate && (
              <Button
                className="button-primary"
                onClick={() => {
                  cancelEdit();
                  setShowCreate(true);
                }}
              >
                Create policy
              </Button>
            )}
          </div>
        </div>

        {policies.length > 0 && (
          <div className="space-y-2">
            {policies.map((policy) => {
              const server = servers.find((item) => item.id === policy.serverId);
              return (
                <div
                  key={policy.id}
                  className={`flex items-center gap-3 rounded-lg border px-4 py-3 ${policy.id === policyId ? 'border-zinc-500 bg-zinc-500/10' : 'border-zinc-800'}`}
                >
                  <button
                    className="min-w-0 flex-1 text-left"
                    onClick={() => {
                      setPolicyId(policy.id);
                      setShowRuleCreate(false);
                      setInputProfileIds([]);
                      setRuleError(null);
                      createRule.reset();
                    }}
                  >
                    <span className="font-medium">{policy.name}</span>
                    <span className="mt-1 block text-sm text-zinc-400">
                      {server?.name ?? 'All servers'} · {policy.maxParallel} parallel ·{' '}
                      {policy.enabled ? (policy.dryRun ? 'Dry run' : 'Active') : 'Disabled'}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {' '}
                    <ConfigActions kind="conversionPolicies" id={policy.id} />
                    <Button
                      className="button-secondary"
                      disabled={isManaged('conversionPolicies', policy.id)}
                      onClick={() => editPolicy(policy)}
                    >
                      Edit
                    </Button>
                    <DeleteAction
                      disabled={
                        isManaged('conversionPolicies', policy.id) ||
                        isManaged('conversionRuleSets', policy.id)
                      }
                      name={policy.name}
                      description="Deletes this policy, its rules and run history, and cancels its queued conversions. Audio files are kept."
                      onDelete={() => api.deleteConversionPolicy({ params: { id: policy.id } })}
                      onDeleted={() => {
                        if (policyId === policy.id) setPolicyId('');
                        if (editingPolicyId === policy.id) cancelEdit();
                        onSaved();
                        void client.invalidateQueries({ queryKey: ['conversion-runs'] });
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!policies.length && !showCreate && !editingPolicyId && (
          <p className="text-sm text-zinc-400">
            No policies yet. Add a policy to connect your profiles.
          </p>
        )}
        {(editingPolicyId || showCreate) && (
          <div className="space-y-4 border-t border-zinc-800 pt-4">
            <h3 className="font-medium">{editingPolicyId ? 'Edit policy' : 'Create policy'}</h3>
            <label className="field">
              Name
              <Input
                placeholder="Audiobooks"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="field">
              Audiobookshelf server
              <select
                className="select"
                value={serverId}
                onChange={(event) => {
                  setServerId(event.target.value);
                  setLibraryId('');
                }}
              >
                <option value="">All servers</option>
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
                  onChange={(event) => setLibraryId(event.target.value)}
                >
                  <option value="">
                    {serverId
                      ? 'All libraries on this server'
                      : 'Choose a server to restrict by library'}
                  </option>
                  {libraries.data?.map((library) => (
                    <option key={library.id} value={library.id}>
                      {library.name}
                    </option>
                  ))}
                </select>
              </label>
            </DisabledHint>
            {serverId && <QueryStatus query={libraries} label="libraries" compact />}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="field">
                Maximum parallel jobs
                <Input
                  type="number"
                  min="1"
                  max="32"
                  value={maxParallel}
                  onChange={(event) => setMaxParallel(Number(event.target.value))}
                />
              </label>
              <label className="field">
                Start delay, seconds
                <Input
                  type="number"
                  min="0"
                  value={startDelaySeconds}
                  onChange={(event) => setStartDelaySeconds(Number(event.target.value))}
                />
              </label>
            </div>
            <label className="flex items-center gap-3 text-sm text-zinc-300">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={(event) => setDryRun(event.target.checked)}
              />
              Dry run (record matches without encoding)
            </label>
            <label className="flex items-center gap-3 text-sm text-zinc-300">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              Policy enabled
            </label>
            <div className="flex gap-3">
              <Button
                className="button-primary"
                disabled={
                  !name.trim() ||
                  maxParallel < 1 ||
                  maxParallel > 32 ||
                  startDelaySeconds < 0 ||
                  createPolicy.isPending
                }
                onClick={() => createPolicy.mutate()}
              >
                {createPolicy.isPending
                  ? 'Saving…'
                  : editingPolicyId
                    ? 'Save changes'
                    : 'Create policy'}
              </Button>
              {(editingPolicyId || showCreate) && (
                <Button
                  className="button-secondary"
                  disabled={createPolicy.isPending}
                  onClick={cancelEdit}
                >
                  Cancel
                </Button>
              )}
            </div>
            {(createPolicy.data?.status === 422 || createPolicy.data?.status === 404) && (
              <p className="text-sm text-red-400">{responseError(createPolicy.data.body)}</p>
            )}
            {createPolicy.error && (
              <p className="text-sm text-red-400">{createPolicy.error.message}</p>
            )}
          </div>
        )}
      </section>

      <section className="panel space-y-5">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="mb-0">Rules for selected policy</h2>
            {!showRuleCreate && policyId && !isManaged('conversionPolicies', policyId) && (
              <Button
                className="button-primary"
                onClick={() => {
                  setInputProfileIds([]);
                  setOutputProfileId('');
                  createRule.reset();
                  setShowRuleCreate(true);
                }}
              >
                Create rule
              </Button>
            )}
          </div>
        </div>

        {!policyId && (
          <p className="text-sm text-zinc-400">Select or create a policy to add rules.</p>
        )}

        {policyId && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-medium">
                {policies.find((policy) => policy.id === policyId)?.name}
              </span>
              <span className="text-zinc-400">First matching rule wins · order breaks ties</span>
            </div>
            <QueryStatus query={rules} label="rules" />
            {rules.data?.length === 0 && (
              <p className="text-sm text-zinc-400">
                No rules yet. Create a rule to connect input and output profiles.
              </p>
            )}
            <div className="space-y-2">
              {rules.data?.map((rule, index) => {
                const input = inputProfiles.find((profile) => profile.id === rule.inputProfileId);
                const output = outputProfiles.find((profile) => profile.id === rule.profileId);
                return (
                  <div className="rounded-lg border border-zinc-800 px-4 py-3" key={rule.id}>
                    <div className="flex items-start gap-3">
                      <span className="rounded bg-zinc-800 px-2 py-1 text-xs">{index + 1}</span>
                      <span className="min-w-0 flex-1 text-sm leading-6">
                        {input?.name ?? 'Source match'} <span className="text-zinc-100">→</span>{' '}
                        {output?.name ?? 'Output profile'}
                        {!rule.enabled && (
                          <span className="ml-2">
                            <StatusBadge status="Disabled" />
                          </span>
                        )}
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2 sm:justify-end">
                      <ConfigActions kind="conversionRules" id={rule.id} />
                      <Button
                        className="button-secondary"
                        aria-label={`Move rule ${index + 1} up`}
                        disabled={
                          index === 0 ||
                          changingRuleId !== null ||
                          isManaged('conversionRuleSets', policyId)
                        }
                        onClick={() => void changeRule(rule.id, 'up')}
                      >
                        ↑
                      </Button>
                      <Button
                        className="button-secondary"
                        aria-label={`Move rule ${index + 1} down`}
                        disabled={
                          index === (rules.data?.length ?? 0) - 1 ||
                          changingRuleId !== null ||
                          isManaged('conversionRuleSets', policyId)
                        }
                        onClick={() => void changeRule(rule.id, 'down')}
                      >
                        ↓
                      </Button>
                      <Button
                        className="button-secondary"
                        disabled={
                          changingRuleId !== null ||
                          isManaged('conversionRules', rule.id) ||
                          isManaged('conversionPolicies', policyId)
                        }
                        onClick={() =>
                          void changeRule(rule.id, rule.enabled ? 'disable' : 'enable')
                        }
                      >
                        {rule.enabled ? 'Disable' : 'Enable'}
                      </Button>
                      <Button
                        className="button-secondary button-delete"
                        disabled={
                          changingRuleId !== null ||
                          isManaged('conversionRules', rule.id) ||
                          isManaged('conversionPolicies', policyId)
                        }
                        onClick={() => void changeRule(rule.id, 'delete')}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
            {ruleError && <p className="text-sm text-red-400">{ruleError}</p>}

            {showRuleCreate && (
              <div className="space-y-4 border-t border-zinc-800 pt-5">
                <h3 className="font-medium">Create rule</h3>
                <fieldset className="space-y-2" disabled={createRule.isPending}>
                  <legend className="mb-2 text-sm font-medium text-zinc-300">
                    When audio matches any of
                  </legend>
                  {!inputProfiles.length && (
                    <p className="text-sm text-zinc-400">
                      Add input profiles in the Profiles tab first.
                    </p>
                  )}
                  <div className="max-h-64 space-y-2 overflow-auto">
                    {inputProfiles.map((profile) => (
                      <label
                        key={profile.id}
                        className={`flex items-start gap-3 rounded-md border p-3 text-sm ${inputProfileIds.includes(profile.id) ? 'border-zinc-500 bg-zinc-900' : 'border-zinc-800'}`}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 shrink-0"
                          aria-label={profile.name}
                          checked={inputProfileIds.includes(profile.id)}
                          onChange={(event) =>
                            setInputProfileIds((current) =>
                              event.target.checked
                                ? [...current, profile.id]
                                : current.filter((id) => id !== profile.id),
                            )
                          }
                        />
                        <span className="min-w-0">
                          <span className="font-medium">{profile.name}</span>
                          <span className="mt-1 block text-xs text-zinc-400">
                            {describeCondition(profile.condition)}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="field">
                  Convert to
                  <select
                    className="select"
                    value={outputProfileId}
                    disabled={createRule.isPending}
                    onChange={(event) => setOutputProfileId(event.target.value)}
                  >
                    <option value="">Choose output profile</option>
                    {outputProfiles.map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap gap-3">
                  <Button
                    className="button-primary"
                    disabled={
                      !inputProfileIds.length ||
                      !outputProfileId ||
                      createRule.isPending ||
                      !rules.isSuccess
                    }
                    onClick={() => createRule.mutate()}
                  >
                    {createRule.isPending
                      ? 'Creating…'
                      : inputProfileIds.length > 1
                        ? `Create ${inputProfileIds.length} rules`
                        : 'Create rule'}
                  </Button>
                  <Button
                    className="button-secondary"
                    disabled={createRule.isPending}
                    onClick={() => {
                      setShowRuleCreate(false);
                      setInputProfileIds([]);
                      setOutputProfileId('');
                      createRule.reset();
                    }}
                  >
                    Cancel
                  </Button>
                </div>
                {createRule.error && (
                  <p role="alert" className="text-sm text-red-400">
                    {createRule.error.message}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
