import type { LibraryWatch } from '@abs-toolbox/contracts/api';
export interface WatchEditorProps {
  watcher?: LibraryWatch;
  onClose(): void;
}
