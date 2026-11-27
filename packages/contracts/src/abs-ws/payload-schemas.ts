import { z } from 'zod';
import type { PayloadFieldNames } from './types.js';

const text = z.string().nullish();
const number = z.number().nullish();
const boolean = z.boolean().nullish();
const strings = z.array(z.string()).nullish();
const json = z.unknown();
function fields<TNames extends string, TSchema extends z.ZodTypeAny>(
  names: TNames,
  schema: TSchema,
): Record<PayloadFieldNames<TNames>, TSchema> {
  return Object.fromEntries(names.split(' ').map((name) => [name, schema])) as Record<
    PayloadFieldNames<TNames>,
    TSchema
  >;
}
const chapter = z.object({ id: number, start: number, end: number, title: text }).passthrough();
const fileMetadata = z
  .object({
    ...fields('filename ext path relPath format', text),
    ...fields('size mtimeMs ctimeMs birthtimeMs', number),
  })
  .passthrough();
const libraryFile = z
  .object({
    ino: text,
    metadata: fileMetadata.nullish(),
    ...fields('isSupplementary', boolean),
    ...fields('addedAt updatedAt', number),
    fileType: text,
  })
  .passthrough();
const audioFile = z
  .object({
    ...fields(
      'ino error format language codec timeBase channelLayout embeddedCoverArt mimeType',
      text,
    ),
    ...fields(
      'index addedAt updatedAt trackNumFromMeta discNumFromMeta trackNumFromFilename discNumFromFilename duration bitRate channels',
      number,
    ),
    manuallyVerified: boolean,
    exclude: boolean,
    metadata: fileMetadata.nullish(),
    chapters: z.array(chapter).nullish(),
    metaTags: z.record(z.string(), json).nullish(),
  })
  .passthrough();
const audioTrack = z
  .object({
    ...fields('index startOffset duration', number),
    ...fields('title contentUrl mimeType codec', text),
    metadata: fileMetadata.nullish(),
  })
  .passthrough();
const metadata = z
  .object({
    ...fields(
      'title titleIgnorePrefix subtitle authorName authorNameLF narratorName seriesName publishedYear publishedDate publisher description descriptionPlain isbn asin language author releaseDate feedUrl imageUrl itunesPageUrl itunesId itunesArtistId type',
      text,
    ),
    explicit: boolean,
    abridged: boolean,
    genres: strings,
    narrators: strings,
    authors: z.array(z.object({ id: text, name: text }).passthrough()).nullish(),
    series: z
      .union([
        z.array(z.object({ id: text, name: text, sequence: text }).passthrough()),
        z.object({ id: text, name: text, sequence: text }).passthrough(),
      ])
      .nullish(),
  })
  .passthrough();
export const episodePayloadSchema = z
  .object({
    id: z.string().min(1),
    ...fields(
      'libraryItemId podcastId oldEpisodeId season episode episodeType title subtitle description guid pubDate',
      text,
    ),
    ...fields('index publishedAt addedAt updatedAt size duration', number),
    enclosure: z.object({ url: text, type: text, length: text }).passthrough().nullish(),
    chapters: z.array(chapter).nullish(),
    audioFile: audioFile.nullish(),
    audioTrack: audioTrack.nullish(),
  })
  .passthrough();
const media = z
  .object({
    ...fields('id libraryItemId coverPath ebookFormat autoDownloadSchedule', text),
    ...fields(
      'numTracks numAudioFiles numChapters duration size numEpisodes lastEpisodeCheck maxEpisodesToKeep maxNewEpisodesToDownload',
      number,
    ),
    metadata: metadata.nullish(),
    tags: strings,
    audioFiles: z.array(audioFile).nullish(),
    chapters: z.array(chapter).nullish(),
    tracks: z.array(audioTrack).nullish(),
    ebookFile: z
      .object({
        ino: text,
        metadata: fileMetadata.nullish(),
        ebookFormat: text,
        addedAt: number,
        updatedAt: number,
      })
      .passthrough()
      .nullish(),
    episodes: z.array(episodePayloadSchema).nullish(),
    autoDownloadEpisodes: boolean,
  })
  .passthrough();
export const libraryItemPayloadSchema = z
  .object({
    id: z.string().min(1),
    libraryId: z.string().min(1),
    ...fields('ino oldLibraryItemId folderId path relPath scanVersion mediaType', text),
    ...fields('mtimeMs ctimeMs birthtimeMs addedAt updatedAt lastScan numFiles size', number),
    isFile: boolean,
    isMissing: boolean,
    isInvalid: boolean,
    media: media.nullish(),
    libraryFiles: z.array(libraryFile).nullish(),
  })
  .passthrough();
export const authorPayloadSchema = z
  .object({
    id: z.string().min(1),
    ...fields('asin name description imagePath libraryId', text),
    ...fields('addedAt updatedAt numBooks', number),
  })
  .passthrough();
export const seriesPayloadSchema = z
  .object({
    id: z.string().min(1),
    ...fields('name nameIgnorePrefix description libraryId', text),
    ...fields('addedAt updatedAt', number),
  })
  .passthrough();
export const libraryPayloadSchema = z
  .object({
    id: z.string().min(1),
    ...fields('name icon mediaType provider lastScanVersion', text),
    ...fields('displayOrder lastScan createdAt lastUpdate', number),
    folders: z
      .array(z.object({ id: text, fullPath: text, libraryId: text, addedAt: number }).passthrough())
      .nullish(),
    settings: z
      .object({
        ...fields(
          'disableWatcher skipMatchingMediaWithAsin skipMatchingMediaWithIsbn audiobooksOnly epubsAllowScriptedContent hideSingleBookSeries onlyShowLaterBooksInContinueSeries',
          boolean,
        ),
        ...fields(
          'coverAspectRatio markAsFinishedTimeRemaining markAsFinishedPercentComplete',
          number,
        ),
        autoScanCronExpression: text,
        podcastSearchRegion: text,
        metadataPrecedence: strings,
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();
export const collectionPayloadSchema = z
  .object({
    id: z.string().min(1),
    libraryId: z.string().optional(),
    name: z.string().optional(),
    description: text,
    lastUpdate: z.number().optional(),
    createdAt: z.number().optional(),
    books: z.array(z.union([libraryItemPayloadSchema, z.string()])).nullish(),
    rssFeed: z.record(z.string(), json).nullish(),
  })
  .passthrough();
export const playlistPayloadSchema = collectionPayloadSchema
  .omit({ books: true, rssFeed: true })
  .extend({
    userId: z.string().optional(),
    items: z
      .array(
        z
          .object({
            libraryItemId: text,
            episodeId: text,
            libraryItem: libraryItemPayloadSchema.nullish(),
            episode: episodePayloadSchema.nullish(),
          })
          .passthrough(),
      )
      .nullish(),
  });
export const mediaProgressPayloadSchema = z
  .object({
    ...fields('id userId libraryItemId episodeId mediaItemId mediaItemType ebookLocation', text),
    ...fields(
      'duration progress currentTime ebookProgress lastUpdate startedAt finishedAt',
      number,
    ),
    isFinished: boolean,
    hideFromContinueListening: boolean,
  })
  .passthrough();
export const userPayloadSchema = z
  .object({
    id: z.string().min(1),
    username: z.string().optional(),
    type: z.string().optional(),
    isActive: z.boolean().optional(),
    email: text,
    isOldToken: boolean,
    isLocked: boolean,
    hasOpenIDLink: boolean,
    lastSeen: number,
    createdAt: number,
    permissions: z
      .object({
        ...fields(
          'download update delete upload createEreader accessAllLibraries accessAllTags accessExplicitContent selectedTagsNotAccessible',
          boolean,
        ),
      })
      .passthrough()
      .nullish(),
    librariesAccessible: strings,
    itemTagsSelected: strings,
    seriesHideFromContinueListening: strings,
    mediaProgress: z.array(mediaProgressPayloadSchema).nullish(),
    bookmarks: z
      .array(
        z
          .object({ libraryItemId: text, title: text, time: number, createdAt: number })
          .passthrough(),
      )
      .nullish(),
  })
  .passthrough();
const deviceInfo = z
  .object({
    ...fields(
      'id userId deviceId ipAddress browserName browserVersion osName osVersion deviceType clientVersion manufacturer model sdkVersion clientName deviceName',
      text,
    ),
  })
  .passthrough();
export const sessionPayloadSchema = z
  .object({
    id: z.string().min(1),
    libraryItemId: z.string().min(1).nullable(),
    ...fields(
      'userId libraryId bookId episodeId mediaType displayAuthor coverPath mediaPlayer serverVersion date dayOfWeek',
      text,
    ),
    displayTitle: z.string().optional(),
    duration: number,
    ...fields(
      'playMethod timeListening startTime currentTime startedAt updatedAt coverAspectRatio',
      number,
    ),
    mediaMetadata: metadata.nullish(),
    chapters: z.array(chapter).nullish(),
    deviceInfo: deviceInfo.nullish(),
    audioTracks: z.array(audioTrack).nullish(),
    libraryItem: libraryItemPayloadSchema.nullish(),
  })
  .passthrough();
export const taskPayloadSchema = z
  .object({
    id: z.string().min(1),
    action: z.string().min(1),
    data: z
      .object({
        libraryItemId: z.string().optional(),
        ...fields(
          'libraryItemDir userId tempFilepath targetFilename targetFilepath itemCachePath coverPath ffmetadataPath mimeType',
          text,
        ),
        duration: number,
        originalTrackPaths: strings,
        inos: strings,
        chapters: z.array(chapter).nullish(),
        audioFiles: z
          .array(
            z
              .object({
                index: number,
                ino: text,
                filename: text,
                path: text,
                cachePath: text,
                duration: number,
              })
              .passthrough(),
          )
          .nullish(),
        ffmetadataObject: z.record(z.string(), json).nullish(),
        metadataObject: z.record(z.string(), json).nullish(),
        encodeOptions: z.record(z.string(), json).nullish(),
        options: z
          .object({ forceEmbedChapters: boolean, backupFiles: boolean })
          .passthrough()
          .nullish(),
      })
      .passthrough(),
    isFailed: z.boolean(),
    isFinished: z.boolean(),
    error: text,
    ...fields('title titleKey description descriptionKey errorKey', text),
    titleSubs: strings,
    descriptionSubs: strings,
    errorSubs: strings,
    showSuccess: boolean,
    startedAt: number,
    finishedAt: number,
  })
  .passthrough();
export const downloadPayloadSchema = z
  .object({
    id: z.string().min(1),
    ...fields(
      'episodeDisplayTitle url libraryItemId libraryId podcastTitle season episode episodeType guid',
      text,
    ),
    ...fields('startedAt createdAt finishedAt publishedAt', number),
    ...fields('isFinished failed appendRandomId podcastExplicit', boolean),
  })
  .passthrough();
export const feedPayloadSchema = z
  .object({
    id: z.string().min(1),
    entityType: text,
    entityId: text,
    feedUrl: text,
    meta: z
      .object({
        ...fields('title description ownerName ownerEmail', text),
        preventIndexing: boolean,
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();
export const sharePayloadSchema = z
  .object({
    id: z.string().min(1),
    ...fields('mediaItemId mediaItemType slug', text),
    ...fields('expiresAt createdAt updatedAt', z.union([z.string(), z.number()]).nullish()),
    isDownloadable: boolean,
  })
  .passthrough();
export const notificationSettingsPayloadSchema = z
  .object({
    id: text,
    appriseType: text,
    appriseApiUrl: text,
    ...fields('maxFailedAttempts maxNotificationQueue notificationDelay', number),
    notifications: z
      .array(
        z
          .object({
            ...fields('id libraryId eventName titleTemplate bodyTemplate type', text),
            urls: strings,
            enabled: boolean,
            lastAttemptFailed: boolean,
            ...fields('lastFiredAt numConsecutiveFailedAttempts numTimesFired createdAt', number),
          })
          .passthrough(),
      )
      .nullish(),
  })
  .passthrough();
export const streamPayloadSchema = z
  .object({
    id: z.string().min(1),
    userId: text,
    libraryItem: libraryItemPayloadSchema.nullish(),
    episode: episodePayloadSchema.nullish(),
    ...fields('segmentLength startTime segmentStartNumber', number),
    playlistPath: text,
    clientPlaylistUri: text,
    isTranscodeComplete: boolean,
  })
  .passthrough();
