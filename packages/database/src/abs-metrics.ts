import { z } from 'zod';
import { absMetricsSettingsSchema } from '@abs-toolbox/contracts/api';
import type { Kysely } from 'kysely';
import type { DB } from './db.generated.js';

const storedSchema = absMetricsSettingsSchema.extend({ tokenHash: z.string().default('') });
export class SqliteAbsMetricsRepository {
  constructor(private readonly db: Kysely<DB>) {}

  async settings() {
    const row = await this.db
      .selectFrom('app_settings')
      .select('value_json')
      .where('key', '=', 'abs-metrics')
      .executeTakeFirst();
    return storedSchema.parse(row ? (JSON.parse(row.value_json) as unknown) : {});
  }

  async save(input: unknown) {
    const value = storedSchema.parse(input);
    const row = {
      key: 'abs-metrics',
      value_json: JSON.stringify(value),
      updated_at: new Date().toISOString(),
    };
    await this.db
      .insertInto('app_settings')
      .values(row)
      .onConflict((conflict) => conflict.column('key').doUpdateSet(row))
      .execute();
    return value;
  }
}
