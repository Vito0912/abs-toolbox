import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ConversionProfile } from '@abs-toolbox/automation/converter';
import { openProxySource } from './network.js';
import type { CachedAudio } from './types.js';

export function audioFormat(profile: ConversionProfile) {
  const container = profile.rssEncoding?.container ?? 'm4b';
  const formats = {
    m4b: { extension: 'm4b', mime: 'audio/mp4', muxer: 'mp4' },
    m4a: { extension: 'm4a', mime: 'audio/mp4', muxer: 'mp4' },
    ogg: { extension: 'ogg', mime: 'audio/ogg', muxer: 'ogg' },
    webm: { extension: 'webm', mime: 'audio/webm', muxer: 'webm' },
    matroska: { extension: 'mka', mime: 'audio/x-matroska', muxer: 'matroska' },
    adts: { extension: 'aac', mime: 'audio/aac', muxer: 'adts' },
  };
  return formats[container === 'auto' ? (profile.codec === 'opus' ? 'ogg' : 'm4a') : container];
}

export async function convertProxyAudio(
  url: string,
  profile: ConversionProfile,
  headers: Record<string, string> = {},
): Promise<CachedAudio> {
  const directory = await mkdtemp(join(tmpdir(), 'toolbox-rss-'));
  const input = join(directory, 'input');
  const format = audioFormat(profile);
  const output = join(directory, `audio.${format.extension}`);
  try {
    const response = await openProxySource(url, headers);
    let size = 0;
    await pipeline(
      response,
      new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          size += chunk.length;
          callback(size > 1024 ** 3 ? new Error('Audio exceeds 1 GiB') : null, chunk);
        },
      }),
      createWriteStream(input, { mode: 0o600 }),
    );
    const args = [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-max_alloc',
      String(64 * 1024 ** 2),
      '-format_whitelist',
      'aac,mp3,ogg,mov,flac,wav,matroska,webm,asf,aiff',
      '-protocol_whitelist',
      'file',
      '-i',
      input,
      '-map',
      '0:a:0',
      '-vn',
      '-map_metadata',
      profile.embedMetadata ? '0' : '-1',
      '-map_metadata:s:a',
      profile.embedMetadata ? '0:s:a:0' : '-1',
      '-map_chapters',
      profile.embedMetadata ? '0' : '-1',
    ];
    if (profile.codec === 'copy') args.push('-c:a', 'copy');
    else
      args.push(
        '-c:a',
        profile.codec === 'opus' ? 'libopus' : 'aac',
        '-b:a',
        `${profile.bitrateKbps}k`,
        '-ac',
        String(profile.channels),
      );
    if (profile.codec === 'opus')
      args.push(
        '-frame_duration',
        String(profile.rssEncoding?.frameDurationMs ?? 20),
        '-vbr',
        profile.rssEncoding?.vbr === false ? 'off' : 'on',
      );
    args.push('-f', format.muxer);
    if (['m4a', 'm4b'].includes(format.extension)) args.push('-movflags', '+faststart');
    args.push('-threads', '2', '-fs', String(1024 ** 3), output);
    await new Promise<void>((resolve, reject) => {
      const child = spawn('ffmpeg', args, { stdio: 'ignore' });
      const deadline = setTimeout(() => child.kill('SIGKILL'), 30 * 60_000);
      child.once('error', () => {
        clearTimeout(deadline);
        reject(new Error('ffmpeg is unavailable'));
      });
      child.once('exit', (code) => {
        clearTimeout(deadline);
        if (code === 0) resolve();
        else reject(new Error('Audio conversion failed'));
      });
    });
    await rm(input, { force: true });
    return { path: output, mime: format.mime, size: (await stat(output)).size };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function removeCachedAudio(audio: CachedAudio) {
  await rm(join(audio.path, '..'), { recursive: true, force: true });
}
