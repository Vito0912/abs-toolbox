import type { LibraryWatchInput, LibraryWatchUpdate } from '@abs-toolbox/contracts/api';
import type { SqliteLibraryWatchRepository } from '@abs-toolbox/database';
import type { LibraryWatchService } from '../modules/library-watch/service.js';

export class LibraryWatchController {
  constructor(
    private readonly repository: SqliteLibraryWatchRepository,
    private readonly service: LibraryWatchService,
  ) {}
  list() {
    return this.repository.list();
  }
  history(id: string) {
    return this.repository.history(id);
  }
  create(input: LibraryWatchInput) {
    return this.service.create(input);
  }
  update(id: string, input: LibraryWatchUpdate) {
    return this.service.update(id, input);
  }
  delete(id: string) {
    return this.service.delete(id);
  }
  scan(id: string) {
    return this.service.enqueue(id);
  }
}
