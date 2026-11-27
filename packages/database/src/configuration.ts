import { sql, type Kysely } from 'kysely';
import type { DB } from './db.generated.js';

type Row = Record<string, string | number | null>;

export async function upsertConfiguration(
  db: Kysely<DB>,
  table: keyof DB,
  values: Row,
  defaults: Row = {},
  key = 'id',
): Promise<void> {
  const row = { ...defaults, ...values };
  const columns = Object.keys(row);
  const changes = Object.keys(values).filter((column) => column !== key);
  await sql`insert into ${sql.table(table)} (${sql.join(columns.map((column) => sql.ref(column)))})
    values (${sql.join(columns.map((column) => sql.val(row[column])))})
    on conflict (${sql.ref(key)}) do update set ${sql.join(changes.map((column) => sql`${sql.ref(column)} = ${sql.val(values[column])}`))}`.execute(
    db,
  );
}
