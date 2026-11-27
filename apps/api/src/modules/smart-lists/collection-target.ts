import type { SmartList, SmartListTargetAdapter } from '@abs-toolbox/automation/smart-lists';
import { AbsRestClient } from '@abs-toolbox/abs/rest';

export class AbsCollectionTargetAdapter implements SmartListTargetAdapter {
  constructor(private readonly rest: AbsRestClient) {}
  loadMembers(targetId: string): Promise<Set<string>> {
    return this.rest.collectionMembers(targetId);
  }
  create(definition: SmartList, firstMembers: string[]): Promise<string> {
    return this.rest.createCollection(definition.name, definition.target.libraryId, firstMembers);
  }
  addMembers(targetId: string, itemIds: string[]): Promise<void> {
    return this.rest.addCollectionMembers(targetId, itemIds);
  }
  removeMembers(targetId: string, itemIds: string[]): Promise<void> {
    return this.rest.removeCollectionMembers(targetId, itemIds);
  }
  reorder(targetId: string, orderedItemIds: string[]): Promise<void> {
    return this.rest.reorderCollection(targetId, orderedItemIds);
  }
}
