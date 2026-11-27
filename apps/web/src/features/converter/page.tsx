import { ConversionScanSettings } from './scan-settings.js';
import {
  LoadingState,
  ErrorState,
  StatusMessage,
  QueryStatus,
  StatusBadge,
} from '../../components/ui/state.js';
import { DeleteAction } from './delete-action.js';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../components/ui/tabs.js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '../../lib/api.js';
import {
  conversionInputProfileSchema,
  conversionPolicySchema,
  conversionProfileSchema,
  conversionRunSchema,
  serverResponseSchema,
} from '@abs-toolbox/contracts/api';
import { InputProfileForm } from './input-profile-form.js';
import { OutputProfileForm } from './output-profile-form.js';
import { PolicyRuleEditor } from './policy-rule-editor.js';
import { Simulation } from './simulation.js';
import { Backfill } from './backfill.js';

export function ConverterPage() {
  const client = useQueryClient();

  const inputProfiles = useQuery({
    queryKey: ['conversion-input-profiles'],
    queryFn: async () =>
      z.array(conversionInputProfileSchema).parse((await api.conversionInputProfiles()).body),
  });

  const outputProfiles = useQuery({
    queryKey: ['conversion-profiles'],
    queryFn: async () =>
      z.array(conversionProfileSchema).parse((await api.conversionProfiles()).body),
  });

  const policies = useQuery({
    queryKey: ['conversion-policies'],
    queryFn: async () =>
      z.array(conversionPolicySchema).parse((await api.conversionPolicies()).body),
  });

  const servers = useQuery({
    queryKey: ['servers'],
    queryFn: async () => z.array(serverResponseSchema).parse((await api.servers()).body),
  });

  const runs = useQuery({
    queryKey: ['conversion-runs'],
    queryFn: async () => z.array(conversionRunSchema).parse((await api.conversionRuns()).body),
  });

  const settings = [inputProfiles, outputProfiles, policies, servers];
  const loading = settings.some((query) => query.isPending);
  const failed = settings.some((query) => query.isError && query.data === undefined);
  const refresh = () => {
    for (const query of settings) void query.refetch();
  };

  return (
    <section className="space-y-6">
      <header>
        <h1>Conversions</h1>
      </header>

      <ConversionScanSettings />

      <Tabs defaultValue="profiles" className="space-y-5">
        <div className="overflow-x-auto pb-1">
          <TabsList aria-label="Conversion sections">
            <TabsTrigger value="profiles">Profiles</TabsTrigger>
            <TabsTrigger value="rules">Policies &amp; rules</TabsTrigger>
            <TabsTrigger value="simulate">Simulate</TabsTrigger>
            <TabsTrigger value="backfill">Backfill</TabsTrigger>
            <TabsTrigger value="history">Runs</TabsTrigger>
          </TabsList>
        </div>
        {!loading && !failed && settings.some((query) => query.isFetching) && (
          <StatusMessage>Refreshing conversion settings…</StatusMessage>
        )}
        {!failed && settings.some((query) => query.isError && query.data !== undefined) && (
          <ErrorState
            message="Could not refresh conversion settings. Showing the last loaded data."
            onRetry={refresh}
          />
        )}
        {loading ? (
          <LoadingState label="Loading conversion settings…" />
        ) : failed ? (
          <ErrorState message="Could not load conversion settings." onRetry={refresh} />
        ) : (
          <>
            <TabsContent value="profiles">
              <div className="grid gap-6 xl:grid-cols-2">
                <InputProfileForm
                  profiles={inputProfiles.data ?? []}
                  onSaved={() =>
                    void client.invalidateQueries({ queryKey: ['conversion-input-profiles'] })
                  }
                />
                <OutputProfileForm
                  profiles={outputProfiles.data ?? []}
                  onSaved={() => {
                    void client.invalidateQueries({ queryKey: ['conversion-profiles'] });
                    void client.invalidateQueries({ queryKey: ['conversion-runs'] });
                  }}
                />
              </div>
            </TabsContent>

            <TabsContent value="rules">
              <PolicyRuleEditor
                servers={servers.data ?? []}
                inputProfiles={inputProfiles.data ?? []}
                outputProfiles={outputProfiles.data ?? []}
                policies={policies.data ?? []}
                onSaved={() => void client.invalidateQueries({ queryKey: ['conversion-policies'] })}
              />
            </TabsContent>

            <TabsContent value="simulate">
              <Simulation servers={servers.data ?? []} policies={policies.data ?? []} />
            </TabsContent>
            <TabsContent value="backfill">
              <Backfill servers={servers.data ?? []} policies={policies.data ?? []} />
            </TabsContent>
            <TabsContent value="history">
              <section className="panel">
                <h2>Recent conversion runs</h2>
                <QueryStatus query={runs} label="conversion runs" />
                {runs.data?.length ? (
                  runs.data.map((run) => (
                    <div className="row" key={run.id}>
                      <span className="text-sm">{run.itemTitle}</span>
                      <div className="flex items-center gap-3">
                        <StatusBadge status={run.status} />
                        <DeleteAction
                          name={run.itemTitle}
                          disabled={run.status === 'encoding' || run.status === 'embedding'}
                          description="Deletes this run record or cancels it if queued. Audio files are kept. Removing successful history allows a future backfill to convert this book again."
                          onDelete={() => api.deleteConversionRun({ params: { id: run.id } })}
                          onDeleted={() =>
                            void client.invalidateQueries({ queryKey: ['conversion-runs'] })
                          }
                        />
                      </div>
                    </div>
                  ))
                ) : runs.isSuccess ? (
                  <p className="text-sm text-zinc-400">No conversion runs yet.</p>
                ) : null}
              </section>
            </TabsContent>
          </>
        )}
      </Tabs>
    </section>
  );
}
