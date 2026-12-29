export type {
  AuthExchangeResult,
  AuthSession,
  FetchLike,
  PullResult,
  PushResult,
  StorageLike,
  SyncableItem,
  SyncUser,
} from './types'

export {
  createAuthClient,
  loadGoogleIdentityScript,
  renderGoogleSignInButton,
} from './authClient'
export type {
  AuthClient,
  AuthClientConfig,
  RenderGoogleSignInButtonOptions,
} from './authClient'

export { createSyncClient } from './syncClient'
export type {
  PullOptions,
  PushOptions,
  SyncClient,
  SyncClientConfig,
} from './syncClient'

export {
  getActiveItems,
  mergeLwwItems,
  pruneTombstones,
  pushWithConflictResolution,
} from './syncEngine'
export type {
  MergeLwwItemsOptions,
  PushWithConflictResolutionParams,
  SyncPushOutcome,
} from './syncEngine'

export {
  createDocSyncController,
  nextMonotonicIso,
} from './docSyncController'
export type {
  DocSyncController,
  DocSyncControllerConfig,
  DocSyncMeta,
  DocSyncSnapshot,
  DocSyncStatus,
} from './docSyncController'
