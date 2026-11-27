export interface SmartListRestReader {
  libraryItems(libraryId: string, filter?: string): AsyncIterable<unknown>;
  libraryFilterData(libraryId: string): Promise<{
    authors: Array<{ id: string; name: string }>;
    series: Array<{ id: string; name: string }>;
    genres: string[];
    tags: string[];
    narrators: string[];
    publishers: string[];
    languages: string[];
    publishedDecades: string[];
  }>;
  libraryItem(itemId: string): Promise<unknown>;
}

export type SmartListUserReader = (userId: string) => Promise<SmartListRestReader>;
