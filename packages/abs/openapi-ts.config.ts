import { defineConfig } from '@hey-api/openapi-ts';

export default defineConfig({
  input: 'https://audiobookend.vito0912.de/audiobookshelf.json',
  output: { path: 'src/rest/generated', header: '// @ts-nocheck' },
  plugins: ['@hey-api/typescript', '@hey-api/sdk', '@hey-api/client-fetch'],
});
