export interface NotificationVariable {
  path: string;
  label: string;
  example: unknown;
  format?: 'json';
  optional?: boolean;
}
export interface NotificationEventDefinition {
  eventType: string;
  label: string;
  filters: readonly string[];
  variables: readonly NotificationVariable[];
}
