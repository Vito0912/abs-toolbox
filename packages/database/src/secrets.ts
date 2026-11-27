import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { DB } from './db.generated.js';

export function parseMasterKey(value: string): Buffer {
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) {
    throw new Error('APP_MASTER_KEY must be a base64 encoded 32-byte key');
  }
  return key;
}

export class EncryptedSecretRepository {
  constructor(
    private readonly db: Kysely<DB>,
    private readonly key: Buffer,
  ) {}

  async save(value: string): Promise<string> {
    const id = randomUUID();
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(Buffer.from(id));
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    await this.db
      .insertInto('secrets')
      .values({ id, nonce, ciphertext, auth_tag: authTag, created_at: new Date().toISOString() })
      .execute();
    return id;
  }

  async get(id: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('secrets')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();
    if (!row) {
      return null;
    }
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(row.nonce));
    decipher.setAAD(Buffer.from(id));
    decipher.setAuthTag(Buffer.from(row.auth_tag));
    return Buffer.concat([decipher.update(Buffer.from(row.ciphertext)), decipher.final()]).toString(
      'utf8',
    );
  }

  async delete(id: string): Promise<void> {
    await this.db.deleteFrom('secrets').where('id', '=', id).execute();
  }
}
