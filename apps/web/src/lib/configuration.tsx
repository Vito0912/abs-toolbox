import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

const configurationSchema = z.object({
  configured: z.boolean(),
  managed: z.array(z.object({ kind: z.string(), id: z.string() })),
  resources: z.array(z.object({ kind: z.string(), id: z.string(), name: z.string() })),
});
export function useConfiguration() {
  const query = useQuery({
    queryKey: ['configuration'],
    queryFn: async () => {
      const result = await fetch('/api/configuration', { cache: 'no-store' });
      if (!result.ok) throw new Error('Could not load configuration ownership');
      return configurationSchema.parse(await result.json());
    },
    staleTime: 30_000,
  });
  return {
    ...query,
    isManaged: (kind: string, id: string | null | undefined) =>
      !!id &&
      (!query.data || query.data.managed.some((entry) => entry.kind === kind && entry.id === id)),
  };
}

export function ConfigActions({ kind, id }: { kind: string; id: string }) {
  const configuration = useConfiguration();
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      {configuration.data && configuration.isManaged(kind, id) && (
        <span
          className="rounded border border-amber-700 px-2 py-1 text-amber-300"
          title="Edit the YAML configuration and restart Toolbox to change this entry."
        >
          Managed by YAML
        </span>
      )}
      <a
        className="button-secondary"
        href={`/api/configuration/export?${new URLSearchParams({ kind, id })}`}
        download="toolbox-config.yaml"
      >
        Export YAML
      </a>
    </span>
  );
}

export function configurationLabel(kind: string): string {
  const labels: Record<string, string> = {
    conversionInputProfiles: 'conversion.inputProfiles',
    conversionProfiles: 'conversion.profiles',
    conversionPolicies: 'conversion.policies',
    conversionRules: 'conversion.rules',
    notificationChannels: 'notifications.channels',
    notificationTemplates: 'notifications.templates',
    notificationRules: 'notifications.rules',
    notificationActions: 'notifications.actions',
    rssFeeds: 'rssProxy.feeds',
  };
  return labels[kind] ?? kind;
}
