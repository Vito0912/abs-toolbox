import { AbsRestError } from '@abs-toolbox/abs/rest';
import { createHash } from 'node:crypto';
import type { WatchSession, WatchProgress } from '@abs-toolbox/contracts/api';
import type { WatchTransferContext } from './types.js';

function replacementSessionId(moveId: string, sessionId: string): string {
  const hash = createHash('sha256').update(`${moveId}:${sessionId}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function sameSession(actual: WatchSession, expected: WatchSession): boolean {
  return (
    actual.id === expected.id &&
    actual.userId === expected.userId &&
    actual.libraryItemId === expected.libraryItemId &&
    actual['bookId'] === expected['bookId'] &&
    actual['libraryId'] === expected['libraryId'] &&
    !actual.episodeId &&
    actual.currentTime === expected.currentTime &&
    actual.startTime === expected.startTime &&
    actual.timeListening === expected.timeListening &&
    actual.startedAt === expected.startedAt &&
    actual.updatedAt === expected.updatedAt &&
    Math.abs(actual.duration - expected.duration) <= 0.1
  );
}

function sameProgress(actual: WatchProgress | undefined, expected: WatchProgress): boolean {
  return (
    !!actual &&
    Math.abs((actual.currentTime ?? 0) - (expected.currentTime ?? 0)) <= 0.01 &&
    Math.abs((actual.duration ?? 0) - (expected.duration ?? 0)) <= 0.01 &&
    actual.isFinished === expected.isFinished &&
    Math.abs(actual.progress - expected.progress) <= 0.00001 &&
    (expected.finishedAt == null || actual.finishedAt === expected.finishedAt)
  );
}

async function prepareProgress({
  admin,
  rest,
  user,
  target,
  move,
  repository,
}: WatchTransferContext) {
  const records = await admin.userProgress(user.userId);
  const presentProgress = records.find(
    (record) => record.libraryItemId === target.id && !record.episodeId,
  );
  const desired =
    presentProgress ??
    user.targetProgress ??
    records.find((record) => record.libraryItemId === move.sourceId && !record.episodeId) ??
    user.progress;
  if (!desired) {
    user.status = 'skipped';
    user.message = 'Sessions exist without progress; retained for manual review.';
    await repository.saveMove(move);
    return null;
  }
  if (user.sessions.some((session) => session.updatedAt >= Date.now())) {
    throw new Error('Session has a future timestamp; transfer stopped');
  }
  await rest.writeProgress(target.id, desired);
  const verified = (await admin.userProgress(user.userId)).find(
    (record) => record.libraryItemId === target.id && !record.episodeId,
  );
  if (
    !sameProgress(verified, desired) ||
    (verified?.lastUpdate ?? 0) <= Math.max(0, ...user.sessions.map((session) => session.updatedAt))
  ) {
    throw new Error('Progress could not be verified; original sessions retained');
  }
  return presentProgress || user.targetProgress ? 'preserved' : 'copied';
}

async function copySessions({
  admin,
  rest,
  user,
  target,
  move,
  repository,
  canTransfer,
}: WatchTransferContext) {
  const copies = user.sessions
    .filter((session) => !user.completedSessionIds.includes(session.id))
    .map((session) => ({
      source: session,
      replacement: {
        ...session,
        id: replacementSessionId(move.id, session.id),
        libraryItemId: target.id,
        libraryId: target.libraryId,
        bookId: target.media.id,
        episodeId: null,
      },
    }));
  const known = new Map(
    (await admin.listeningSessions(user.userId)).map((session) => [session.id, session]),
  );
  for (const { replacement } of copies) {
    if (!(await canTransfer())) {
      user.status = 'skipped';
      user.message = 'User transfer access was disabled.';
      await repository.saveMove(move);
      return null;
    }
    if (!known.has(replacement.id)) {
      await rest.importListeningSession(replacement);
    }
  }
  const verifiedSessions = new Map(
    (await admin.listeningSessions(user.userId)).map((session) => [session.id, session]),
  );
  for (const { source, replacement } of copies) {
    const original = verifiedSessions.get(source.id);
    if (original && !sameSession(original, source)) {
      throw new Error('Original session changed during transfer; original retained');
    }
    const actual = verifiedSessions.get(replacement.id);
    if (!actual || !sameSession(actual, replacement)) {
      throw new Error('Session copy could not be verified; original retained');
    }
  }
  return copies;
}

async function removeOriginals(
  context: WatchTransferContext,
  copies: NonNullable<Awaited<ReturnType<typeof copySessions>>>,
) {
  const { admin, user, move, repository, canTransfer } = context;
  for (const { source } of copies) {
    if (!(await canTransfer())) {
      user.status = 'skipped';
      user.message = 'User transfer access was disabled; original session retained.';
      await repository.saveMove(move);
      return false;
    }
    await admin.deleteListeningSession(source.id);
    user.completedSessionIds.push(source.id);
    await repository.saveMove(move);
  }
  return true;
}

export async function transferWatchUser(context: WatchTransferContext): Promise<void> {
  const { rest, user, target, move, repository } = context;
  if ((await rest.currentUser()).id !== user.userId) {
    throw new Error('Managed key belongs to a different user');
  }
  try {
    const accessible = await rest.watchBook(target.id);
    if (!accessible || accessible.libraryId !== target.libraryId) {
      throw new Error('Target book metadata or library changed');
    }
  } catch (error) {
    if (!(error instanceof AbsRestError) || ![403, 404].includes(error.status)) {
      throw error;
    }
    user.status = 'skipped';
    user.message =
      'User cannot access the destination library or book; original sessions and progress retained.';
    await repository.saveMove(move);
    return;
  }

  const progress = await prepareProgress(context);
  if (!progress) {
    return;
  }
  const copies = await copySessions(context);
  if (!copies || !(await removeOriginals(context, copies))) {
    return;
  }

  user.status = 'completed';
  user.message =
    progress === 'preserved'
      ? 'Sessions transferred; existing target progress preserved.'
      : 'Sessions and progress transferred.';
  await repository.saveMove(move);
}
