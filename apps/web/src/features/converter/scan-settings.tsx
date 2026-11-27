import { useConfiguration } from '../../lib/configuration.js';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { scanSettingsSchema } from '@abs-toolbox/contracts/api';
import { api, responseError } from '../../lib/api.js';
import { Button } from '../../components/ui/button.js';
import { ScanSettingsEditor } from '../../components/ui/scan-settings.js';
import { QueryStatus } from '../../components/ui/state.js';
import type { ConversionScanFormProps } from './types.js';

function ConversionScanForm({ settings, onSaved, onCancel }: ConversionScanFormProps) {
  const [mode, setMode] = useState(settings.scanMode);
  const [interval, setInterval] = useState(settings.scanIntervalMinutes);
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: async () => {
      const response = await api.updateConversionScanSettings({
        body: { scanMode: mode, scanIntervalMinutes: interval },
      });
      if (response.status !== 200) throw new Error(responseError(response.body));
    },
    onSuccess: async () => {
      onSaved();
      await client.invalidateQueries({ queryKey: ['conversion-scan-settings'] });
    },
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!save.isPending) save.mutate();
      }}
    >
      <ScanSettingsEditor
        mode={mode}
        interval={interval}
        onModeChange={setMode}
        onIntervalChange={setInterval}
        disabled={save.isPending}
      />
      {save.error && <p role="alert">{save.error.message}</p>}
      <div className="flex justify-end gap-2">
        <Button
          className="button-secondary"
          disabled={
            save.isPending || !Number.isInteger(interval) || interval < 1 || interval > 10080
          }
        >
          {save.isPending ? 'Saving…' : 'Save scan schedule'}
        </Button>
        <Button
          type="button"
          className="button-secondary"
          disabled={save.isPending}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function ConversionScanSettings() {
  const { isManaged } = useConfiguration();
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState(false);
  const settings = useQuery({
    queryKey: ['conversion-scan-settings'],
    queryFn: async () => scanSettingsSchema.parse((await api.conversionScanSettings()).body),
  });
  return (
    <section className="panel space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>Scan schedule · all conversion policies</h2>
        {isManaged('conversionScan', 'settings') && (
          <span className="text-xs text-amber-300">Managed by YAML</span>
        )}
        {!editing && (
          <Button
            className="button-secondary"
            disabled={!settings.data || isManaged('conversionScan', 'settings')}
            onClick={() => {
              setEditing(true);
              setSaved(false);
            }}
          >
            Edit scan schedule
          </Button>
        )}
      </div>
      <QueryStatus query={settings} label="conversion scan schedule" />
      {settings.data && !editing && (
        <p>
          {settings.data.scanMode === 'manual'
            ? 'Manual recovery scans only'
            : settings.data.scanMode === 'interval'
              ? `Every ${settings.data.scanIntervalMinutes} minutes`
              : settings.data.scanMode === 'on-reconnect'
                ? 'On WebSocket reconnect'
                : 'On boot'}
        </p>
      )}
      {settings.data && editing && (
        <ConversionScanForm
          key={JSON.stringify(settings.data)}
          settings={settings.data}
          onSaved={() => {
            setSaved(true);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      )}
      {saved && <p role="status">Conversion scan schedule saved.</p>}
    </section>
  );
}
