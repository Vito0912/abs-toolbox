import type { Kysely } from 'kysely';
import type { DB } from './db.generated.js';
import type { StoredAbsEvent } from './types.js';

export class SqliteAbsEventRepository {
  private recorded = 0;

  constructor(private readonly db: Kysely<DB>) {}

  async record(event: StoredAbsEvent): Promise<void> {
    await this.db
      .insertInto('abs_event_log')
      .values({
        id: event.id,
        server_id: event.serverId,
        connection_kind: event.connectionKind,
        abs_user_id: event.userId,
        event_name: event.eventName,
        audience: event.audience,
        validation: event.validation,
        payload_json: JSON.stringify(event.payload ?? null),
        domain_event_json: event.domainEvent === null ? null : JSON.stringify(event.domainEvent),
        received_at: event.receivedAt,
      })
      .execute();

    this.recorded += 1;
    if (this.recorded % 100 === 0) {
      await this.db
        .deleteFrom('abs_event_log')
        .where('id', 'in', (query) =>
          query
            .selectFrom('abs_event_log')
            .select('id')
            .orderBy('received_at', 'desc')
            .limit(2_147_483_647)
            .offset(10_000),
        )
        .execute();
    }
  }

  async recent(serverId?: string): Promise<StoredAbsEvent[]> {
    let query = this.db.selectFrom('abs_event_log').selectAll();

    if (serverId) {
      query = query.where('server_id', '=', serverId);
    }

    const rows = await query.orderBy('received_at', 'desc').limit(200).execute();

    return rows.map((row) => ({
      id: row.id ?? '',
      serverId: row.server_id,
      connectionKind: row.connection_kind,
      userId: row.abs_user_id,
      eventName: row.event_name,
      audience: row.audience,
      validation: row.validation,
      payload: JSON.parse(row.payload_json) as unknown,
      domainEvent: row.domain_event_json ? (JSON.parse(row.domain_event_json) as unknown) : null,
      receivedAt: row.received_at,
    }));
  }
}
