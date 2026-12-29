import type { SyncClient } from './syncClient'
import { pushWithConflictResolution } from './syncEngine'
import type { StorageLike } from './types'

const DEFAULT_DEBOUNCE_MS = 1500
const DEFAULT_MAX_RETRIES = 3
const DEFAULT_PULL_THROTTLE_MS = 10_000

export interface DocSyncMeta {
  etag: string | null
  lastSyncedAt: string | null
  localUpdatedAt: string
  dirty: boolean
}

export type DocSyncStatus =
  | 'idle'
  | 'hydrating'
  | 'synced'
  | 'syncing'
  | 'pending'
  | 'offline'
  | 'error'

export interface DocSyncSnapshot {
  status: DocSyncStatus
  hydrated: boolean
  dirty: boolean
  inFlight: boolean
  lastSyncedAt: string | null
  etag: string | null
  localUpdatedAt: string
  error: string | null
}

export interface DocSyncControllerConfig<T> {
  client: SyncClient
  appId: string
  docKey: string
  metaStorageKey: string
  storage?: StorageLike | null
  debounceMs?: number
  maxRetries?: number
  now?: () => number
  isSignedIn: () => boolean
  isOnline?: () => boolean
  getInitialLocalUpdatedAt: () => string
  getLocalDoc: (meta: DocSyncMeta) => T
  applyRemoteDoc: (doc: T) => void
  normalizeRemoteDoc?: (raw: unknown) => T | null
  merge: (local: T, remote: T) => T
  isEqual: (a: T, b: T) => boolean
  getDocUpdatedAt?: (doc: T) => string | null
  shouldSeedOnNotFound?: (localDoc: T, meta: DocSyncMeta) => boolean
}

export interface DocSyncController {
  getSnapshot(): DocSyncSnapshot
  subscribe(listener: (snapshot: DocSyncSnapshot) => void): () => void
  notifyLocalChange(): void
  hydrate(): Promise<void>
  syncNow(): Promise<void>
  pullIfStale(minIntervalMs?: number): Promise<void>
  handleSignIn(): Promise<void>
  handleSignOut(): void
  handleOnline(): Promise<void>
  handleOffline(): void
  dispose(): void
}

export const nextMonotonicIso = (
  previousIso: string | null | undefined,
  nowMs: number = Date.now()
): string => {
  const prevMs = previousIso ? Date.parse(previousIso) : 0
  const safePrevMs = Number.isNaN(prevMs) ? 0 : prevMs
  const nextMs = Math.max(nowMs, safePrevMs + 1)
  return new Date(nextMs).toISOString()
}

const getDefaultStorage = (): StorageLike | null => {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    return null
  }
  return null
}

const defaultIsOnline = (): boolean => {
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.onLine === 'boolean'
  ) {
    return navigator.onLine
  }
  return true
}

const isValidIso = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && !Number.isNaN(Date.parse(value))

const loadStoredMeta = (
  storage: StorageLike | null,
  storageKey: string,
  fallbackLocalUpdatedAt: () => string
): DocSyncMeta => {
  if (storage) {
    try {
      const raw = storage.getItem(storageKey)
      if (raw) {
        const parsed: unknown = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') {
          const record = parsed as Record<string, unknown>
          const etag =
            typeof record.etag === 'string' && record.etag.length > 0
              ? record.etag
              : null
          const lastSyncedAt = isValidIso(record.lastSyncedAt)
            ? record.lastSyncedAt
            : null
          const localUpdatedAt = isValidIso(record.localUpdatedAt)
            ? record.localUpdatedAt
            : fallbackLocalUpdatedAt()
          const dirty = Boolean(record.dirty)

          return {
            etag,
            lastSyncedAt,
            localUpdatedAt,
            dirty,
          }
        }
      }
    } catch {
      // Ignore malformed storage entries and fall back to fresh meta.
    }
  }

  return {
    etag: null,
    lastSyncedAt: null,
    localUpdatedAt: fallbackLocalUpdatedAt(),
    dirty: false,
  }
}

type FlightAction = 'hydrate' | 'sync' | 'push'

export const createDocSyncController = <T>(
  config: DocSyncControllerConfig<T>
): DocSyncController => {
  const storage =
    config.storage !== undefined ? config.storage : getDefaultStorage()
  const debounceMs = config.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES
  const now = config.now ?? Date.now
  const isOnline = config.isOnline ?? defaultIsOnline

  const meta: DocSyncMeta = loadStoredMeta(
    storage,
    config.metaStorageKey,
    config.getInitialLocalUpdatedAt
  )

  let status: DocSyncStatus = 'idle'
  let error: string | null = null
  let hydrated = false
  let inFlight = false
  let activePromise: Promise<void> | null = null
  let hasPendingChanges = false
  let pendingSyncNow = false
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let lastPullAttemptMs = 0
  let sessionGeneration = 0
  let applyingRemoteDepth = 0
  let disposed = false

  const listeners = new Set<(snapshot: DocSyncSnapshot) => void>()

  const persistMeta = () => {
    if (!storage) {
      return
    }
    try {
      storage.setItem(config.metaStorageKey, JSON.stringify(meta))
    } catch {
      // Ignore storage quota/access errors.
    }
  }

  const getSnapshot = (): DocSyncSnapshot => ({
    status,
    hydrated,
    dirty: meta.dirty,
    inFlight,
    lastSyncedAt: meta.lastSyncedAt,
    etag: meta.etag,
    localUpdatedAt: meta.localUpdatedAt,
    error,
  })

  const emit = () => {
    if (disposed) {
      return
    }
    const snapshot = getSnapshot()
    listeners.forEach((listener) => {
      listener(snapshot)
    })
  }

  const setStatus = (nextStatus: DocSyncStatus, nextError: string | null) => {
    status = nextStatus
    error = nextError
    emit()
  }

  const clearDebounceTimer = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  const withEchoGuard = (fn: () => void) => {
    applyingRemoteDepth += 1
    try {
      fn()
    } finally {
      applyingRemoteDepth -= 1
    }
  }

  const syncLocalUpdatedAtFromDoc = (doc: T) => {
    const docTs = config.getDocUpdatedAt?.(doc)
    if (!docTs || !isValidIso(docTs)) {
      return
    }
    const docMs = Date.parse(docTs)
    const currentMs = Date.parse(meta.localUpdatedAt)
    if (Number.isNaN(currentMs) || docMs > currentMs) {
      meta.localUpdatedAt = new Date(docMs).toISOString()
    }
  }

  const isStaleGeneration = (gen: number): boolean =>
    disposed || gen !== sessionGeneration || !config.isSignedIn()

  const executePush = async (gen: number): Promise<void> => {
    if (isStaleGeneration(gen) || !hydrated) {
      return
    }

    hasPendingChanges = false
    const localDoc = config.getLocalDoc(meta)
    setStatus('syncing', null)

    const outcome = await pushWithConflictResolution<T>({
      client: config.client,
      appId: config.appId,
      docKey: config.docKey,
      localData: localDoc,
      etag: meta.etag,
      merge: config.merge,
      maxRetries,
    })

    if (isStaleGeneration(gen)) {
      return
    }

    if (outcome.status === 'ok') {
      meta.etag = outcome.etag
      meta.lastSyncedAt = new Date(now()).toISOString()

      if (outcome.hadConflict) {
        if (hasPendingChanges) {
          const latestLocal = config.getLocalDoc(meta)
          const reMerged = config.merge(latestLocal, outcome.data)
          if (!config.isEqual(reMerged, latestLocal)) {
            withEchoGuard(() => config.applyRemoteDoc(reMerged))
          }
          syncLocalUpdatedAtFromDoc(reMerged)
          meta.dirty = true
          persistMeta()
          emit()
          return
        }

        const currentLocal = config.getLocalDoc(meta)
        if (!config.isEqual(outcome.data, currentLocal)) {
          withEchoGuard(() => config.applyRemoteDoc(outcome.data))
        }
        syncLocalUpdatedAtFromDoc(outcome.data)
        meta.dirty = false
        persistMeta()
        setStatus('synced', null)
        return
      }

      if (hasPendingChanges) {
        meta.dirty = true
        persistMeta()
        emit()
        return
      }

      meta.dirty = false
      persistMeta()
      setStatus('synced', null)
      return
    }

    if (outcome.status === 'unauthorized') {
      hydrated = false
      hasPendingChanges = false
      setStatus('idle', null)
      return
    }

    meta.dirty = true
    persistMeta()
    hasPendingChanges = false

    if (outcome.status === 'payload-too-large') {
      setStatus('error', 'Sync payload exceeds server size limit')
      return
    }

    if (outcome.status === 'conflict-exhausted') {
      setStatus('error', 'Sync conflict could not be resolved')
      return
    }

    setStatus(isOnline() ? 'error' : 'offline', outcome.message)
  }

  const executePullAndReconcile = async (
    gen: number,
    isHydrate: boolean
  ): Promise<void> => {
    if (isStaleGeneration(gen)) {
      return
    }

    lastPullAttemptMs = now()
    setStatus(isHydrate ? 'hydrating' : 'syncing', null)

    const pullResult = await config.client.pull<T>(
      config.appId,
      config.docKey,
      { etag: meta.etag }
    )

    if (isStaleGeneration(gen)) {
      return
    }

    if (pullResult.status === 'not-found') {
      hydrated = true
      hasPendingChanges = false
      const localDoc = config.getLocalDoc(meta)
      const shouldSeed = config.shouldSeedOnNotFound
        ? config.shouldSeedOnNotFound(localDoc, meta)
        : meta.dirty

      if (shouldSeed) {
        meta.etag = null
        meta.dirty = true
        persistMeta()
        await executePush(gen)
        return
      }

      meta.etag = null
      meta.dirty = false
      meta.lastSyncedAt = new Date(now()).toISOString()
      persistMeta()
      setStatus('synced', null)
      return
    }

    if (pullResult.status === 'updated') {
      const remoteDoc = config.normalizeRemoteDoc
        ? config.normalizeRemoteDoc(pullResult.data)
        : pullResult.data

      if (remoteDoc === null) {
        setStatus('error', 'Invalid remote document payload')
        return
      }

      hasPendingChanges = false
      const localDoc = config.getLocalDoc(meta)
      const merged = config.merge(localDoc, remoteDoc)

      meta.etag = pullResult.etag
      hydrated = true

      if (!config.isEqual(merged, localDoc)) {
        withEchoGuard(() => config.applyRemoteDoc(merged))
      }
      syncLocalUpdatedAtFromDoc(merged)

      if (!config.isEqual(merged, remoteDoc)) {
        meta.dirty = true
        persistMeta()
        await executePush(gen)
        return
      }

      meta.dirty = false
      meta.lastSyncedAt = new Date(now()).toISOString()
      persistMeta()
      setStatus('synced', null)
      return
    }

    if (pullResult.status === 'not-modified') {
      hydrated = true
      meta.lastSyncedAt = new Date(now()).toISOString()
      persistMeta()

      if (meta.dirty || hasPendingChanges) {
        await executePush(gen)
        return
      }

      setStatus('synced', null)
      return
    }

    if (pullResult.status === 'unauthorized') {
      hydrated = false
      hasPendingChanges = false
      setStatus('idle', null)
      return
    }

    // Pull error: keep hydration gate unchanged (if false, pushes remain blocked).
    setStatus(isOnline() ? 'error' : 'offline', pullResult.message)
  }

  const startFlight = (initialAction: FlightAction): Promise<void> => {
    if (disposed || !config.isSignedIn()) {
      return Promise.resolve()
    }

    if (inFlight && activePromise) {
      if (initialAction === 'hydrate' || initialAction === 'sync') {
        pendingSyncNow = true
      } else {
        hasPendingChanges = true
      }
      return activePromise
    }

    clearDebounceTimer()
    const gen = sessionGeneration
    inFlight = true
    emit()

    const promise = (async () => {
      let nextAction: FlightAction | null = initialAction

      try {
        while (nextAction !== null) {
          if (isStaleGeneration(gen)) {
            break
          }

          if (nextAction === 'hydrate') {
            await executePullAndReconcile(gen, true)
          } else if (nextAction === 'sync') {
            await executePullAndReconcile(gen, false)
          } else {
            await executePush(gen)
          }

          if (isStaleGeneration(gen)) {
            break
          }

          if (pendingSyncNow) {
            pendingSyncNow = false
            nextAction = hydrated ? 'sync' : 'hydrate'
          } else if (hasPendingChanges && hydrated && isOnline()) {
            nextAction = 'push'
          } else {
            nextAction = null
          }
        }
      } finally {
        if (gen === sessionGeneration) {
          inFlight = false
          activePromise = null
          emit()
        }
      }
    })()

    activePromise = promise
    return promise
  }

  const scheduleDebouncedPush = () => {
    clearDebounceTimer()
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      if (disposed || !config.isSignedIn() || !hydrated) {
        return
      }
      if (!isOnline()) {
        setStatus('offline', null)
        return
      }
      if (inFlight) {
        hasPendingChanges = true
        return
      }
      void startFlight('push')
    }, debounceMs)
  }

  const notifyLocalChange = () => {
    if (disposed || applyingRemoteDepth > 0) {
      return
    }

    meta.localUpdatedAt = nextMonotonicIso(meta.localUpdatedAt, now())
    meta.dirty = true
    persistMeta()

    if (!config.isSignedIn()) {
      emit()
      return
    }

    // Hydration gate: never push before an initial pull has completed.
    if (!hydrated) {
      emit()
      return
    }

    if (inFlight) {
      hasPendingChanges = true
      emit()
      return
    }

    if (!isOnline()) {
      clearDebounceTimer()
      setStatus('offline', null)
      return
    }

    setStatus('pending', null)
    scheduleDebouncedPush()
  }

  const hydrate = (): Promise<void> => {
    if (disposed || !config.isSignedIn()) {
      return Promise.resolve()
    }
    if (!isOnline()) {
      setStatus('offline', null)
      return Promise.resolve()
    }
    return startFlight('hydrate')
  }

  const syncNow = (): Promise<void> => {
    if (disposed || !config.isSignedIn()) {
      return Promise.resolve()
    }
    if (!isOnline()) {
      setStatus('offline', null)
      return Promise.resolve()
    }
    return startFlight(hydrated ? 'sync' : 'hydrate')
  }

  const pullIfStale = (
    minIntervalMs: number = DEFAULT_PULL_THROTTLE_MS
  ): Promise<void> => {
    if (disposed || !config.isSignedIn() || !isOnline() || inFlight) {
      return Promise.resolve()
    }
    if (now() - lastPullAttemptMs < minIntervalMs) {
      return Promise.resolve()
    }
    return syncNow()
  }

  const handleSignIn = (): Promise<void> => {
    if (disposed) {
      return Promise.resolve()
    }
    hydrated = false
    error = null
    return hydrate()
  }

  const handleSignOut = () => {
    sessionGeneration += 1
    clearDebounceTimer()
    hydrated = false
    inFlight = false
    activePromise = null
    hasPendingChanges = false
    pendingSyncNow = false
    lastPullAttemptMs = 0
    meta.etag = null
    meta.lastSyncedAt = null
    persistMeta()
    setStatus('idle', null)
  }

  const handleOnline = (): Promise<void> => {
    if (disposed || !config.isSignedIn()) {
      return Promise.resolve()
    }
    if (!hydrated) {
      return hydrate()
    }
    if (meta.dirty || status === 'offline' || status === 'error') {
      return syncNow()
    }
    return Promise.resolve()
  }

  const handleOffline = () => {
    if (disposed || !config.isSignedIn()) {
      return
    }
    clearDebounceTimer()
    if (!inFlight && (meta.dirty || !hydrated || status === 'pending')) {
      setStatus('offline', null)
    }
  }

  const subscribe = (
    listener: (snapshot: DocSyncSnapshot) => void
  ): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const dispose = () => {
    disposed = true
    sessionGeneration += 1
    clearDebounceTimer()
    listeners.clear()
  }

  return {
    getSnapshot,
    subscribe,
    notifyLocalChange,
    hydrate,
    syncNow,
    pullIfStale,
    handleSignIn,
    handleSignOut,
    handleOnline,
    handleOffline,
    dispose,
  }
}
