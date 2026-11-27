import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from '@prometheus-io/client';

export class ToolboxMetrics {
  readonly registry = new Registry();
  private readonly smartMemberCounts = new Map<string, number>();
  readonly info = new Gauge({
    name: 'abs_toolbox_info',
    help: 'Toolbox build information',
    labelNames: ['version'] as const,
    registers: [this.registry],
  });
  readonly adminSockets = new Gauge({
    name: 'abs_toolbox_abs_admin_socket_connected',
    help: 'Connected ABS admin sockets',
    registers: [this.registry],
  });
  readonly userSockets = new Gauge({
    name: 'abs_toolbox_abs_user_sockets_connected',
    help: 'Connected ABS user sockets',
    registers: [this.registry],
  });
  readonly browserSockets = new Gauge({
    name: 'abs_toolbox_browser_socket_connections',
    help: 'Connected browser sockets',
    registers: [this.registry],
  });
  readonly jobs = new Gauge({
    name: 'abs_toolbox_jobs',
    help: 'Jobs by current state',
    labelNames: ['status'] as const,
    registers: [this.registry],
  });
  readonly jobsTotal = new Counter({
    name: 'abs_toolbox_jobs_total',
    help: 'Completed job attempts by kind and result',
    labelNames: ['kind', 'status'] as const,
    registers: [this.registry],
  });
  readonly jobDuration = new Histogram({
    name: 'abs_toolbox_job_duration_seconds',
    help: 'Job attempt duration',
    labelNames: ['kind', 'status'] as const,
    registers: [this.registry],
  });
  readonly conversions = new Counter({
    name: 'abs_toolbox_conversion_total',
    help: 'Completed conversions by result',
    labelNames: ['status'] as const,
    registers: [this.registry],
  });
  readonly notifications = new Counter({
    name: 'abs_toolbox_notification_total',
    help: 'Notification deliveries by result',
    labelNames: ['provider', 'status'] as const,
    registers: [this.registry],
  });
  readonly notificationDuration = new Histogram({
    name: 'abs_toolbox_notification_duration_seconds',
    help: 'Notification delivery attempt duration',
    labelNames: ['provider', 'status'] as const,
    registers: [this.registry],
  });
  readonly conversionDuration = new Histogram({
    name: 'abs_toolbox_conversion_duration_seconds',
    help: 'Conversion run duration',
    labelNames: ['status'] as const,
    registers: [this.registry],
  });
  readonly absEvents = new Counter({
    name: 'abs_toolbox_abs_events_total',
    help: 'Received ABS events by event name and validation',
    labelNames: ['event', 'validation'] as const,
    registers: [this.registry],
  });
  readonly socketReconnects = new Counter({
    name: 'abs_toolbox_abs_socket_reconnects_total',
    help: 'ABS socket reconnects',
    labelNames: ['kind'] as const,
    registers: [this.registry],
  });
  readonly validationFailures = new Counter({
    name: 'abs_toolbox_abs_event_validation_failures_total',
    help: 'ABS events rejected by runtime validation',
    registers: [this.registry],
  });
  readonly unknownEvents = new Counter({
    name: 'abs_toolbox_abs_unknown_events_total',
    help: 'ABS events not yet in the event registry',
    registers: [this.registry],
  });
  readonly smartListReconciliations = new Counter({
    name: 'abs_toolbox_smart_list_reconciliations_total',
    help: 'Smart List full reconciliations',
    labelNames: ['status'] as const,
    registers: [this.registry],
  });
  readonly smartListReconciliationDuration = new Histogram({
    name: 'abs_toolbox_smart_list_reconciliation_duration_seconds',
    help: 'Smart List full reconciliation duration',
    registers: [this.registry],
  });
  readonly smartListMembers = new Gauge({
    name: 'abs_toolbox_smart_list_members',
    help: 'Total expected Smart List memberships',
    registers: [this.registry],
  });
  readonly smartListItemsAdded = new Counter({
    name: 'abs_toolbox_smart_list_items_added_total',
    help: 'Items added to Smart Lists',
    registers: [this.registry],
  });
  readonly smartListItemsRemoved = new Counter({
    name: 'abs_toolbox_smart_list_items_removed_total',
    help: 'Items removed from Smart Lists',
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry, prefix: 'abs_toolbox_' });
    this.info.set({ version: '0.1.0' }, 1);
  }
  setJobCounts(counts: Record<string, number>): void {
    for (const status of ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'skipped']) {
      this.jobs.set({ status }, counts[status] ?? 0);
    }
  }
  setSmartListMembers(id: string, count: number): void {
    this.smartMemberCounts.set(id, count);
    this.smartListMembers.set(
      [...this.smartMemberCounts.values()].reduce((sum, value) => sum + value, 0),
    );
  }
  async render(): Promise<string> {
    return this.registry.metrics();
  }
  get contentType(): string {
    return this.registry.contentType;
  }
}
