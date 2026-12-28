export interface SyncUser {
  id: string
  email: string
}

export interface AuthSession {
  token: string
  user: SyncUser
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export type FetchLike = typeof fetch

export type AuthExchangeResult =
  | { status: 'ok'; session: AuthSession }
  | { status: 'unauthorized'; message: string }
  | { status: 'forbidden'; message: string }
  | { status: 'error'; message: string; httpStatus?: number }

export type PullResult<T> =
  | { status: 'updated'; data: T; etag: string }
  | { status: 'not-modified' }
  | { status: 'not-found' }
  | { status: 'unauthorized' }
  | { status: 'error'; message: string; httpStatus?: number }

export type PushResult =
  | { status: 'ok'; etag: string; updatedAt: number }
  | { status: 'conflict' }
  | { status: 'payload-too-large' }
  | { status: 'unauthorized' }
  | { status: 'error'; message: string; httpStatus?: number }

export interface SyncableItem {
  id: string
  updatedAt: string
  deletedAt?: string
}
