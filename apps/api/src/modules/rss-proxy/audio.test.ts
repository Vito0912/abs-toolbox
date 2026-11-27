import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { openProxySource } from './network.js';
import { convertProxyAudio, removeCachedAudio } from './audio.js';

vi.mock('./network.js', () => ({ openProxySource: vi.fn() }));
let hasFfmpeg = true;
try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
} catch {
  hasFfmpeg = false;
}

describe('RSS local audio conversion', () => {
  it.skipIf(!hasFfmpeg)(
    'downloads once and converts the local file using the selected output profile',
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'toolbox-audio-test-'));
      try {
        const input = join(directory, 'source.wav');
        execFileSync('ffmpeg', [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=0.2',
          '-metadata',
          'title=Source title',
          input,
        ]);
        vi.mocked(openProxySource).mockResolvedValue(
          Readable.from([await readFile(input)]) as IncomingMessage,
        );
        for (const [codec, container] of [
          ['aac', 'm4b'],
          ['aac', 'm4a'],
          ['aac', 'adts'],
          ['aac', 'matroska'],
          ['opus', 'ogg'],
          ['opus', 'webm'],
          ['opus', 'matroska'],
          ['opus', 'm4b'],
          ['opus', 'm4a'],
        ] as const) {
          const audio = await convertProxyAudio('https://public.example/audio', {
            id: 'profile',
            name: 'Audio',
            codec,
            bitrateKbps: 48,
            channels: 1,
            embedMetadata: container === 'm4b',
            rssEncoding: { container, frameDurationMs: 40, vbr: false },
          });
          try {
            expect(audio.size).toBeGreaterThan(0);
            const metadata = z
              .object({
                streams: z.array(z.object({ codec_name: z.string(), channels: z.number() })),
                format: z.object({ tags: z.record(z.string(), z.string()).optional() }),
                packets: z.array(z.object({ size: z.string() })),
              })
              .parse(
                JSON.parse(
                  execFileSync(
                    'ffprobe',
                    [
                      '-v',
                      'error',
                      '-show_streams',
                      '-show_format',
                      '-show_packets',
                      '-of',
                      'json',
                      audio.path,
                    ],
                    {
                      encoding: 'utf8',
                    },
                  ),
                ),
              );
            expect(metadata.streams[0]).toMatchObject({ codec_name: codec, channels: 1 });
            expect(metadata.format.tags?.title).toBe(
              container === 'm4b' ? 'Source title' : undefined,
            );
            if (codec === 'opus')
              expect(new Set(metadata.packets.map((packet) => packet.size))).toEqual(
                new Set(['240']),
              );
          } finally {
            await removeCachedAudio(audio);
          }
          vi.mocked(openProxySource).mockResolvedValue(
            Readable.from([await readFile(input)]) as IncomingMessage,
          );
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    15_000,
  );
});
