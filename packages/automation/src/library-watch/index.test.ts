import { describe, expect, it } from 'vitest';
import { findBookMoves, matchesMovedBook, watchBookSchema } from './index.js';

function book(id: string, missing = false) {
  return watchBookSchema.parse({
    id,
    libraryId: 'library',
    mediaType: 'book',
    isMissing: missing,
    media: {
      id: `media-${id}`,
      metadata: {
        title: 'A Book',
        authors: [{ id: 'author', name: 'An Author' }],
        narrators: ['Narrator'],
        asin: 'edition-a',
      },
      audioFiles: [{ metadata: { filename: 'book.m4b', size: 12345678 }, duration: 1500 }],
    },
  });
}

describe('conservative move matching', () => {
  it('requires a missing source and a present book, including across libraries', () => {
    expect(matchesMovedBook(book('old', true), book('new'))).toBe(true);
    expect(matchesMovedBook(book('old'), book('new'))).toBe(false);
    expect(matchesMovedBook(book('old', true), book('new', true))).toBe(false);
    expect(matchesMovedBook(book('old', true), { ...book('new'), libraryId: 'other' })).toBe(true);
    expect(matchesMovedBook(book('old', true), { ...book('new'), isInvalid: true })).toBe(false);
  });
  it.each(['title', 'author', 'filename', 'size', 'duration', 'edition', 'narrator', 'file count'])(
    'rejects a mismatch in %s',
    (field) => {
      const target = book('new');
      if (field === 'title') target.media.metadata.title = 'Different book';
      if (field === 'author') target.media.metadata.authors[0]!.name = 'Other author';
      if (field === 'filename') target.media.audioFiles[0]!.metadata.filename = 'other.m4b';
      if (field === 'size') target.media.audioFiles[0]!.metadata.size += 1;
      if (field === 'duration') target.media.audioFiles[0]!.duration += 1;
      if (field === 'edition') target.media.metadata.asin = 'edition-b';
      if (field === 'narrator') target.media.metadata.narrators = ['Other narrator'];
      if (field === 'file count')
        target.media.audioFiles.push(structuredClone(target.media.audioFiles[0]!));
      expect(matchesMovedBook(book('old', true), target)).toBe(false);
    },
  );
  it('does not use duration or metadata alone and rejects incomplete file data', () => {
    expect(
      watchBookSchema.safeParse({
        ...book('new'),
        media: { ...book('new').media, audioFiles: [{ duration: 1500 }] },
      }).success,
    ).toBe(false);
  });
  it('rejects ambiguity in both directions', () => {
    expect(findBookMoves([book('old', true), book('new'), book('copy')])).toMatchObject({
      matches: [],
      ambiguousCount: 1,
    });
    expect(findBookMoves([book('old', true), book('other-old', true), book('new')])).toMatchObject({
      matches: [],
      ambiguousCount: 2,
    });
  });
  it('ignores changed parent paths and inodes, and accepts reordered complete file lists', () => {
    const source = book('old', true);
    source.media.audioFiles.push({
      metadata: { filename: 'part2.m4b', size: 987654 },
      duration: 123,
    });
    const target = {
      ...structuredClone(source),
      id: 'new',
      isMissing: false,
      path: '/new/path',
      ino: 'new-inode',
    };
    target.media.audioFiles.reverse();
    expect(matchesMovedBook(source, target)).toBe(true);
  });
});
