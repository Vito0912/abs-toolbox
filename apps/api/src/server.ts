import { mkdir } from 'node:fs/promises';
import { readConfig } from './config/index.js';
import { createApp } from './app.js';

const config = readConfig();
await mkdir(config.DATA_DIR, { recursive: true, mode: 0o700 });
process.umask(0o077);
const app = await createApp(config);

const stop = async () => {
  await app.fastify.close();
};
process.once('SIGINT', () => {
  void stop();
});
process.once('SIGTERM', () => {
  void stop();
});

try {
  await app.fastify.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  app.fastify.log.error(error);
  await app.fastify.close();
  process.exitCode = 1;
}
