import { describe, expect, it } from 'vitest';
import { redactAbsEventPayload } from './event-redaction.js';

describe('ABS event payload redaction', () => {
  it('removes nested credentials without changing ordinary event data', () => {
    const payload = {
      id: 'book-1',
      passwordHash: 'hashed-password',
      credentials: { arbitraryProviderKey: 'private-key' },
      media: { title: 'Dune', authorization: 'Bearer secret' },
      users: [
        { id: 'alice', apiKey: 'key-1' },
        { id: 'bob', tokens: { access_token: 'token-2', refreshToken: 'token-3' } },
      ],
      webhook_url: 'https://example.test/private',
    };

    expect(redactAbsEventPayload(payload)).toEqual({
      id: 'book-1',
      passwordHash: '[REDACTED]',
      credentials: '[REDACTED]',
      media: { title: 'Dune', authorization: '[REDACTED]' },
      users: [
        { id: 'alice', apiKey: '[REDACTED]' },
        {
          id: 'bob',
          tokens: { access_token: '[REDACTED]', refreshToken: '[REDACTED]' },
        },
      ],
      webhook_url: '[REDACTED]',
    });
    expect(payload.users[0]?.apiKey).toBe('key-1');
  });
});
