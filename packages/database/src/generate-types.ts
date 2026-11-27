import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { openDatabase } from './index.js';

const directory = await mkdtemp(join(tmpdir(), 'abs-toolbox-types-'));
try {
  const filename = join(directory, 'schema.sqlite');
  const handle = await openDatabase(filename);
  await handle.close();
  const command = resolve('node_modules/.bin/kysely-codegen');
  const child = spawn(
    command,
    ['--dialect', 'sqlite', '--url', filename, '--out-file', 'src/db.generated.ts'],
    { stdio: 'inherit' },
  );
  const code = await new Promise<number>((done) => child.on('exit', (value) => done(value ?? 1)));
  if (code !== 0) {
    process.exitCode = code;
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
