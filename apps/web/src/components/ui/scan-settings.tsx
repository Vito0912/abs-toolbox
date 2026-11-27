import { Input } from './input.js';
import type { ScanSettingsProps } from './types.js';

export function ScanSettingsEditor({
  mode,
  allowManual = true,
  interval,
  disabled,
  onModeChange,
  onIntervalChange,
}: ScanSettingsProps) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="field">
        Recovery scan mode
        <select
          className="select"
          value={mode}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value as typeof mode;
            onModeChange(next);
            if (
              next !== 'interval' &&
              (!Number.isInteger(interval) || interval < 1 || interval > 10080)
            )
              onIntervalChange(60);
          }}
        >
          {allowManual && <option value="manual">Manual recovery scans only</option>}
          <option value="on-boot">On boot</option>
          <option value="on-reconnect">On WebSocket reconnect</option>
          <option value="interval">Periodic scans (interval)</option>
        </select>
      </label>
      {mode === 'interval' && (
        <label className="field">
          Scan interval (minutes)
          <Input
            type="number"
            required
            min={1}
            max={10080}
            step={1}
            value={interval}
            disabled={disabled}
            onChange={(event) => onIntervalChange(Number(event.target.value))}
          />
        </label>
      )}
    </div>
  );
}
