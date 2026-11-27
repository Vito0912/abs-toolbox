import { ConfigActions, useConfiguration, configurationLabel } from '../../lib/configuration.js';
import { QueryStatus } from '../../components/ui/state.js';

export function ConfigurationPage() {
  const configuration = useConfiguration();
  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1>Configuration</h1>
        <a
          className="button-secondary"
          href="/api/configuration/export"
          download="toolbox-config.yaml"
        >
          Export all as YAML
        </a>
      </header>
      <div className="panel space-y-2">
        <p>
          {configuration.data?.configured
            ? 'A YAML configuration file is active.'
            : 'Set CONFIG_FILE to load a YAML configuration at startup.'}
        </p>
        <p className="text-sm text-zinc-400">
          Entries managed by YAML are locked. Edit the file and restart Toolbox to apply changes.
          Removing an entry from the file keeps it and unlocks it in the UI.
        </p>
        <p className="text-sm text-zinc-400">
          Exports include dependencies and replace credentials with environment variable references.
          Set those variables before loading the YAML. Stable IDs update existing entries.
        </p>
      </div>
      <QueryStatus query={configuration} label="configuration" />
      {configuration.data && (
        <div className="panel space-y-3">
          <h2>Export individual entries</h2>
          {configuration.data.resources.map((resource) => (
            <div className="row" key={`${resource.kind}:${resource.id}`}>
              <div>
                <div>{resource.name}</div>
                <div className="text-xs text-zinc-400">{configurationLabel(resource.kind)}</div>
              </div>
              <ConfigActions kind={resource.kind} id={resource.id} />
            </div>
          ))}
          {!configuration.data.resources.length && <p>No entries configured yet.</p>}
        </div>
      )}
    </section>
  );
}
