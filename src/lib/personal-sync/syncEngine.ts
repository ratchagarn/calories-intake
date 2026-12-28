import type { SyncClient } from './syncClient'
import type { SyncableItem } from './types'

const DEFAULT_MAX_RETRIES = 3

export interface PushWithConflictResolutionParams<T> {
  client: SyncClient
  appId: string
  docKey: string
  localData: T
  etag?: string | null
  merge: (local: T, remote: T) => T
  maxRetries?: number
  signal?: AbortSignal
}

export type SyncPushOutcome<T> =
  | {
      status: 'ok'
      data: T
      etag: string
      updatedAt: number
      attempts: number
      hadConflict: boolean
    }
  | {
      status: 'conflict-exhausted'
      lastRemoteData?: T
      lastRemoteEtag?: string
      attempts: number
    }
  | { status: 'payload-too-large' }
  | { status: 'unauthorized' }
  | { status: 'error'; message: string; httpStatus?: number }

export const pushWithConflictResolution = async <T>(
  params: PushWithConflictResolutionParams<T>
): Promise<SyncPushOutcome<T>> => {
  const {
    client,
    appId,
    docKey,
    localData,
    merge,
    maxRetries = DEFAULT_MAX_RETRIES,
    signal,
  } = params

  let currentData = localData
  let currentEtag: string | null = params.etag ?? null
  let attempts = 0
  let hadConflict = false
  let lastRemoteData: T | undefined
  let lastRemoteEtag: string | undefined

  while (attempts <= maxRetries) {
    attempts += 1

    const pushResult = await client.push<T>(appId, docKey, currentData, {
      etag: currentEtag,
      signal,
    })

    if (pushResult.status === 'ok') {
      return {
        status: 'ok',
        data: currentData,
        etag: pushResult.etag,
        updatedAt: pushResult.updatedAt,
        attempts,
        hadConflict,
      }
    }

    if (pushResult.status === 'payload-too-large') {
      return { status: 'payload-too-large' }
    }

    if (pushResult.status === 'unauthorized') {
      return { status: 'unauthorized' }
    }

    if (pushResult.status === 'error') {
      return {
        status: 'error',
        message: pushResult.message,
        httpStatus: pushResult.httpStatus,
      }
    }

    // 412 conflict
    hadConflict = true

    if (attempts > maxRetries) {
      return {
        status: 'conflict-exhausted',
        lastRemoteData,
        lastRemoteEtag,
        attempts,
      }
    }

    const pullResult = await client.pull<T>(appId, docKey, { signal })

    if (pullResult.status === 'updated') {
      lastRemoteData = pullResult.data
      lastRemoteEtag = pullResult.etag
      currentData = merge(currentData, pullResult.data)
      currentEtag = pullResult.etag
      continue
    }

    if (pullResult.status === 'not-found') {
      lastRemoteData = undefined
      lastRemoteEtag = undefined
      currentEtag = null
      continue
    }

    if (pullResult.status === 'unauthorized') {
      return { status: 'unauthorized' }
    }

    if (pullResult.status === 'error') {
      return {
        status: 'error',
        message: pullResult.message,
        httpStatus: pullResult.httpStatus,
      }
    }

    return {
      status: 'error',
      message: 'Unexpected not-modified response during conflict re-pull',
    }
  }

  return {
    status: 'conflict-exhausted',
    lastRemoteData,
    lastRemoteEtag,
    attempts,
  }
}

const parseEpoch = (iso: string | undefined): number => {
  if (!iso) {
    return 0
  }
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? 0 : ms
}

const getEffectiveTimestamp = (item: SyncableItem): number =>
  Math.max(parseEpoch(item.updatedAt), parseEpoch(item.deletedAt))

export interface MergeLwwItemsOptions {
  tieBreaker?: 'remote' | 'local'
}

export const mergeLwwItems = <T extends SyncableItem>(
  localItems: readonly T[],
  remoteItems: readonly T[],
  options?: MergeLwwItemsOptions
): T[] => {
  const tieBreaker = options?.tieBreaker ?? 'remote'
  const merged = new Map<string, T>()

  for (const item of localItems) {
    merged.set(item.id, item)
  }

  for (const remoteItem of remoteItems) {
    const localItem = merged.get(remoteItem.id)
    if (!localItem) {
      merged.set(remoteItem.id, remoteItem)
      continue
    }

    const localTs = getEffectiveTimestamp(localItem)
    const remoteTs = getEffectiveTimestamp(remoteItem)

    if (remoteTs > localTs) {
      merged.set(remoteItem.id, remoteItem)
    } else if (localTs > remoteTs) {
      merged.set(localItem.id, localItem)
    } else {
      const localDeleted = Boolean(localItem.deletedAt)
      const remoteDeleted = Boolean(remoteItem.deletedAt)

      if (remoteDeleted !== localDeleted) {
        merged.set(remoteItem.id, remoteDeleted ? remoteItem : localItem)
      } else {
        merged.set(
          remoteItem.id,
          tieBreaker === 'local' ? localItem : remoteItem
        )
      }
    }
  }

  return Array.from(merged.values())
}

export const getActiveItems = <T extends SyncableItem>(
  items: readonly T[]
): T[] => items.filter((item) => !item.deletedAt)

export const pruneTombstones = <T extends SyncableItem>(
  items: readonly T[],
  maxAgeMs: number,
  nowMs: number = Date.now()
): T[] =>
  items.filter((item) => {
    if (!item.deletedAt) {
      return true
    }
    const deletedEpoch = parseEpoch(item.deletedAt)
    return nowMs - deletedEpoch <= maxAgeMs
  })
