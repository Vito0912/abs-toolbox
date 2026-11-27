import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  platform: 'node',
  outDir: 'dist',
  clean: true,
  noExternal: [/^@abs-toolbox\//],
  external: ['better-sqlite3'],
  banner: {
    js: "import { createRequire as createBundledRequire } from 'node:module'; const require = createBundledRequire(import.meta.url);",
  },
});
