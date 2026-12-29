import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createDocSyncController,
  nextMonotonicIso,
} from './docSyncController'
import type { DocSyncMeta } from './docSyncController'
import type { SyncClient } from './syncClient'
import type { PullResult, PushResult, StorageLike } from './types'

interface TestDoc {
  value: string
  updatedAt: string
}

const createMemoryStorage = (
  initial: Record<string, string> = {}
): StorageLike => {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
}

const createDeferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const createMockClient = (
  overrides: Partial<SyncClient> = {}
): SyncClient => ({
  pull: vi.fn(),
  push: vi.fn(),
  ...overrides,
})

const mergeDocs = (local: TestDoc, remote: TestDoc): TestDoc =>
  Date.parse(local.updatedAt) > Date.parse(remote.updatedAt) ? local : remote

const areDocsEqual = (a: TestDoc, b: TestDoc): boolean =>
  a.value === b.value && a.updatedAt === b.updatedAt

describe('nextMonotonicIso', () => {
  it('advances strictly by +1ms when wall clock is equal or behind previous timestamp', () => {
    const prev = '2026-12-29T02:00:00.500Z'
    const sameMs = Date.parse(prev)
    const earlierMs = sameMs - 5000

    expect(nextMonotonicIso(prev, sameMs)).toBe('2026-12-29T02:00:00.501Z')
    expect(nextMonotonicIso(prev, earlierMs)).toBe('2026-12-29T02:00:00.501Z')
    expect(nextMonotonicIso(prev, sameMs + 250)).toBe(
      '2026-12-29T02:00:00.750Z'
    )
  })
})

describe('createDocSyncController', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-29T02:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('enforces hydration gate: blocks pushes before initial pull succeeds', async () => {
    const storage = createMemoryStorage()
    let localValue = 'initial'
    const push = vi.fn()
    const pull = vi
      .fn()
      .mockResolvedValueOnce({ status: 'error', message: 'offline' })

    const controller = createDocSyncController<TestDoc>({
      client: createMockClient({ pull, push }),
      appId: 'test-app',
      docKey: 'daily',
      metaStorageKey: 'meta_daily',
      storage,
      debounceMs: 1500,
      now: () => Date.now(),
      isSignedIn: () => true,
      isOnline: () => true,
      getInitialLocalUpdatedAt: () => '1970-01-01T00:00:00.000Z',
      getLocalDoc: (meta) => ({
        value: localValue,
        updatedAt: meta.localUpdatedAt,
      }),
      applyRemoteDoc: (doc) => {
        localValue = doc.value
      },
      merge: mergeDocs,
      isEqual: areDocsEqual,
      getDocUpdatedAt: (doc) => doc.updatedAt,
    })

    // Local change before hydration must NOT trigger push
    localValue = 'edited-before-hydrate'
    controller.notifyLocalChange()
    await vi.advanceTimersByTimeAsync(5000)
    expect(push).not.toHaveBeenCalled()
    expect(controller.getSnapshot().dirty).toBe(true)
    expect(controller.getSnapshot().hydrated).toBe(false)

    // Failed hydration keeps gate closed
    await controller.hydrate()
    expect(controller.getSnapshot().hydrated).toBe(false)
    expect(controller.getSnapshot().status).toBe('error')

    localValue = 'edited-after-failed-hydrate'
    controller.notifyLocalChange()
    await vi.advanceTimersByTimeAsync(5000)
    expect(push).not.toHaveBeenCalled()
  })

  it('reconciles on 404: skips seeding fresh device, seeds existing data', async () => {
    const pushFresh = vi.fn()
    const pullFresh = vi
      .fn()
      .mockResolvedValue({ status: 'not-found' })

    const freshController = createDocSyncController<TestDoc>({
      client: createMockClient({ pull: pullFresh, push: pushFresh }),
      appId: 'test-app',
      docKey: 'daily',
      metaStorageKey: 'meta_fresh',
      storage: createMemoryStorage(),
      now: () => Date.now(),
      isSignedIn: () => true,
      getInitialLocalUpdatedAt: () => '1970-01-01T00:00:00.000Z',
      getLocalDoc: (meta) => ({ value: '', updatedAt: meta.localUpdatedAt }),
      applyRemoteDoc: vi.fn(),
      merge: mergeDocs,
      isEqual: areDocsEqual,
      shouldSeedOnNotFound: (doc, meta) => meta.dirty || doc.value.length > 0,
    })

    await freshController.hydrate()
    expect(pushFresh).not.toHaveBeenCalled()
    expect(freshController.getSnapshot().hydrated).toBe(true)
    expect(freshController.getSnapshot().status).toBe('synced')

    const pushExisting = vi.fn().mockResolvedValue({
      status: 'ok',
      etag: '"v1"',
      updatedAt: Date.now(),
    })
    const pullExisting = vi
      .fn()
      .mockResolvedValue({ status: 'not-found' })

    const existingController = createDocSyncController<TestDoc>({
      client: createMockClient({ pull: pullExisting, push: pushExisting }),
      appId: 'test-app',
      docKey: 'daily',
      metaStorageKey: 'meta_existing',
      storage: createMemoryStorage(),
      now: () => Date.now(),
      isSignedIn: () => true,
      getInitialLocalUpdatedAt: () => '2026-12-29T01:00:00.000Z',
      getLocalDoc: (meta) => ({
        value: 'local-data',
        updatedAt: meta.localUpdatedAt,
      }),
      applyRemoteDoc: vi.fn(),
      merge: mergeDocs,
      isEqual: areDocsEqual,
      shouldSeedOnNotFound: (doc, meta) => meta.dirty || doc.value.length > 0,
    })

    await existingController.hydrate()
    expect(pushExisting).toHaveBeenCalledTimes(1)
    expect(existingController.getSnapshot().etag).toBe('"v1"')
    expect(existingController.getSnapshot().status).toBe('synced')
  })

  it('reconciles on 200: applies remote without pushing back when remote wins, pushes back when local wins', async () => {
    // Case A: Remote wins (fresh device)
    let localValA = 'empty'
    const pushA = vi.fn()
    const pullA = vi.fn().mockResolvedValue({
      status: 'updated',
      etag: '"r1"',
      data: { value: 'cloud-data', updatedAt: '2026-12-29T01:30:00.000Z' },
    })

    const controllerA = createDocSyncController<TestDoc>({
      client: createMockClient({ pull: pullA, push: pushA }),
      appId: 'test-app',
      docKey: 'daily',
      metaStorageKey: 'meta_a',
      storage: createMemoryStorage(),
      now: () => Date.now(),
      isSignedIn: () => true,
      getInitialLocalUpdatedAt: () => '1970-01-01T00:00:00.000Z',
      getLocalDoc: (meta) => ({
        value: localValA,
        updatedAt: meta.localUpdatedAt,
      }),
      applyRemoteDoc: (doc) => {
        localValA = doc.value
      },
      merge: mergeDocs,
      isEqual: areDocsEqual,
      getDocUpdatedAt: (doc) => doc.updatedAt,
    })

    await controllerA.hydrate()
    expect(localValA).toBe('cloud-data')
    expect(pushA).not.toHaveBeenCalled()
    expect(controllerA.getSnapshot().etag).toBe('"r1"')
    expect(controllerA.getSnapshot().dirty).toBe(false)

    // Case B: Local wins -> pushes back using remote ETag
    let localValB = 'newer-local'
    const pushB = vi.fn().mockResolvedValue({
      status: 'ok',
      etag: '"r2"',
      updatedAt: Date.now(),
    })
    const pullB = vi.fn().mockResolvedValue({
      status: 'updated',
      etag: '"r1"',
      data: { value: 'older-cloud', updatedAt: '2026-12-29T01:00:00.000Z' },
    })

    const controllerB = createDocSyncController<TestDoc>({
      client: createMockClient({ pull: pullB, push: pushB }),
      appId: 'test-app',
      docKey: 'daily',
      metaStorageKey: 'meta_b',
      storage: createMemoryStorage(),
      now: () => Date.now(),
      isSignedIn: () => true,
      getInitialLocalUpdatedAt: () => '2026-12-29T01:45:00.000Z',
      getLocalDoc: (meta) => ({
        value: localValB,
        updatedAt: meta.localUpdatedAt,
      }),
      applyRemoteDoc: (doc) => {
        localValB = doc.value
      },
      merge: mergeDocs,
      isEqual: areDocsEqual,
      getDocUpdatedAt: (doc) => doc.updatedAt,
    })

    await controllerB.hydrate()
    expect(localValB).toBe('newer-local')
    expect(pushB).toHaveBeenCalledTimes(1)
    expect(pushB).toHaveBeenCalledWith(
      'test-app',
      'daily',
      { value: 'newer-local', updatedAt: '2026-12-29T01:45:00.000Z' },
      { etag: '"r1"', signal: undefined }
    )
    expect(controllerB.getSnapshot().etag).toBe('"r2"')
    expect(controllerB.getSnapshot().dirty).toBe(false)
  })

  it('coalesces rapid local edits with debounce and queues edits during in-flight push (single-flight)', async () => {
    let localVal = 'v0'
    const firstPushDeferred = createDeferred<PushResult>()
    const push = vi
      .fn()
      .mockImplementationOnce(() => firstPushDeferred.promise)
      .mockResolvedValueOnce({
        status: 'ok',
        etag: '"v3"',
        updatedAt: Date.now(),
      })
    const pull = vi
      .fn()
      .mockResolvedValue({ status: 'not-found' })

    const controller = createDocSyncController<TestDoc>({
      client: createMockClient({ pull, push }),
      appId: 'test-app',
      docKey: 'daily',
      metaStorageKey: 'meta_sf',
      storage: createMemoryStorage(),
      debounceMs: 1500,
      now: () => Date.now(),
      isSignedIn: () => true,
      getInitialLocalUpdatedAt: () => '1970-01-01T00:00:00.000Z',
      getLocalDoc: (meta) => ({
        value: localVal,
        updatedAt: meta.localUpdatedAt,
      }),
      applyRemoteDoc: (doc) => {
        localVal = doc.value
      },
      merge: mergeDocs,
      isEqual: areDocsEqual,
      shouldSeedOnNotFound: () => false,
    })

    await controller.hydrate()

    // Rapid edits within debounce window coalesce into 1 push
    localVal = 'v1'
    controller.notifyLocalChange()
    await vi.advanceTimersByTimeAsync(500)
    localVal = 'v2'
    controller.notifyLocalChange()
    await vi.advanceTimersByTimeAsync(1499)
    expect(push).not.toHaveBeenCalled()

    // Trigger debounce
    await vi.advanceTimersByTimeAsync(1)
    expect(push).toHaveBeenCalledTimes(1)
    expect(push).toHaveBeenNthCalledWith(
      1,
      'test-app',
      'daily',
      expect.objectContaining({ value: 'v2' }),
      { etag: null, signal: undefined }
    )

    // Edit while push #1 is still in flight -> must NOT fire concurrent push #2
    localVal = 'v3'
    controller.notifyLocalChange()
    await vi.advanceTimersByTimeAsync(3000)
    expect(push).toHaveBeenCalledTimes(1)

    // Resolve push #1 -> controller immediately flushes push #2 with new ETag '"v2"'
    firstPushDeferred.resolve({
      status: 'ok',
      etag: '"v2"',
      updatedAt: Date.now(),
    })
    await vi.runAllTimersAsync()

    expect(push).toHaveBeenCalledTimes(2)
    expect(push).toHaveBeenNthCalledWith(
      2,
      'test-app',
      'daily',
      expect.objectContaining({ value: 'v3' }),
      { etag: '"v2"', signal: undefined }
    )
    expect(controller.getSnapshot().etag).toBe('"v3"')
    expect(controller.getSnapshot().dirty).toBe(false)
    expect(controller.getSnapshot().status).toBe('synced')
  })

  it('prevents echo pushes when applyRemoteDoc triggers notifyLocalChange', async () => {
    let localVal = ''
    const push = vi.fn()
    const pull = vi.fn().mockResolvedValue({
      status: 'updated',
      etag: '"r1"',
      data: { value: 'from-cloud', updatedAt: '2026-12-29T01:00:00.000Z' },
    })

    let triggerReentry: () => void = () => undefined
    const controller = createDocSyncController<TestDoc>({
      client: createMockClient({ pull, push }),
      appId: 'test-app',
      docKey: 'daily',
      metaStorageKey: 'meta_echo',
      storage: createMemoryStorage(),
      debounceMs: 1500,
      now: () => Date.now(),
      isSignedIn: () => true,
      getInitialLocalUpdatedAt: () => '1970-01-01T00:00:00.000Z',
      getLocalDoc: (meta) => ({
        value: localVal,
        updatedAt: meta.localUpdatedAt,
      }),
      applyRemoteDoc: (doc) => {
        localVal = doc.value
        // Simulate accidental re-entry from state subscriber
        triggerReentry()
      },
      merge: mergeDocs,
      isEqual: areDocsEqual,
      getDocUpdatedAt: (doc) => doc.updatedAt,
    })
    triggerReentry = () => controller.notifyLocalChange()

    await controller.hydrate()
    await vi.advanceTimersByTimeAsync(5000)

    expect(localVal).toBe('from-cloud')
    expect(push).not.toHaveBeenCalled()
    expect(controller.getSnapshot().dirty).toBe(false)
    expect(controller.getSnapshot().status).toBe('synced')
  })

  it('applies merged remote state on 412 conflict without echo-pushing', async () => {
    let localVal = 'local-edit'
    const pull = vi
      .fn()
      // Initial hydration
      .mockResolvedValueOnce({
        status: 'updated',
        etag: '"v1"',
        data: { value: 'base', updatedAt: '2026-12-29T01:00:00.000Z' },
      })
      // Re-pull during 412 conflict resolution
      .mockResolvedValueOnce({
        status: 'updated',
        etag: '"v2"',
        data: { value: 'remote-newer', updatedAt: '2026-12-29T03:00:00.000Z' },
      })
    const push = vi
      .fn()
      .mockResolvedValueOnce({ status: 'conflict' })
      .mockResolvedValueOnce({
        status: 'ok',
        etag: '"v3"',
        updatedAt: Date.now(),
      })

    let triggerReentry: () => void = () => undefined
    const controller = createDocSyncController<TestDoc>({
      client: createMockClient({ pull, push }),
      appId: 'test-app',
      docKey: 'daily',
      metaStorageKey: 'meta_412',
      storage: createMemoryStorage(),
      debounceMs: 1500,
      now: () => Date.now(),
      isSignedIn: () => true,
      getInitialLocalUpdatedAt: () => '1970-01-01T00:00:00.000Z',
      getLocalDoc: (meta) => ({
        value: localVal,
        updatedAt: meta.localUpdatedAt,
      }),
      applyRemoteDoc: (doc) => {
        localVal = doc.value
        triggerReentry()
      },
      merge: mergeDocs,
      isEqual: areDocsEqual,
      getDocUpdatedAt: (doc) => doc.updatedAt,
    })
    triggerReentry = () => controller.notifyLocalChange()

    await controller.hydrate()
    expect(localVal).toBe('base')

    // Local edit triggers debounced push -> 412 -> re-pull -> remote-newer wins -> retry push -> applied locally
    localVal = 'local-edit'
    controller.notifyLocalChange()
    await vi.advanceTimersByTimeAsync(1500)

    expect(push).toHaveBeenCalledTimes(2)
    expect(localVal).toBe('remote-newer')
    expect(controller.getSnapshot().etag).toBe('"v3"')
    expect(controller.getSnapshot().dirty).toBe(false)

    // Ensure no echo push fires after applying conflict-merged remote state
    await vi.advanceTimersByTimeAsync(5000)
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('throttles pullIfStale, flushes on handleOnline, and discards stale flights on handleSignOut', async () => {
    let signedIn = true
    let online = true
    let localVal = 'init'
    const pullDeferred = createDeferred<PullResult<TestDoc>>()

    const pull = vi
      .fn()
      .mockResolvedValueOnce({ status: 'not-found' })
      .mockResolvedValueOnce({ status: 'not-modified' })
      .mockImplementationOnce(() => pullDeferred.promise)

    const push = vi.fn().mockResolvedValue({
      status: 'ok',
      etag: '"v1"',
      updatedAt: Date.now(),
    })

    const storage = createMemoryStorage()
    const controller = createDocSyncController<TestDoc>({
      client: createMockClient({ pull, push }),
      appId: 'test-app',
      docKey: 'daily',
      metaStorageKey: 'meta_lifecycle',
      storage,
      debounceMs: 1500,
      now: () => Date.now(),
      isSignedIn: () => signedIn,
      isOnline: () => online,
      getInitialLocalUpdatedAt: () => '1970-01-01T00:00:00.000Z',
      getLocalDoc: (meta: DocSyncMeta) => ({
        value: localVal,
        updatedAt: meta.localUpdatedAt,
      }),
      applyRemoteDoc: (doc) => {
        localVal = doc.value
      },
      merge: mergeDocs,
      isEqual: areDocsEqual,
      shouldSeedOnNotFound: () => false,
    })

    await controller.hydrate()
    expect(pull).toHaveBeenCalledTimes(1)

    // Within 10s throttle -> skipped
    await vi.advanceTimersByTimeAsync(5000)
    await controller.pullIfStale(10_000)
    expect(pull).toHaveBeenCalledTimes(1)

    // After 10s -> pulls
    await vi.advanceTimersByTimeAsync(5000)
    await controller.pullIfStale(10_000)
    expect(pull).toHaveBeenCalledTimes(2)

    // Offline edit stays dirty and flushes on handleOnline
    online = false
    localVal = 'offline-edit'
    controller.notifyLocalChange()
    expect(controller.getSnapshot().status).toBe('offline')
    expect(push).not.toHaveBeenCalled()

    online = true
    const onlinePromise = controller.handleOnline()
    // Sign out while pull is in flight -> stale response must be ignored
    signedIn = false
    controller.handleSignOut()
    pullDeferred.resolve({
      status: 'updated',
      etag: '"stale"',
      data: { value: 'stale-cloud', updatedAt: '2026-12-29T05:00:00.000Z' },
    })
    await onlinePromise

    expect(localVal).toBe('offline-edit')
    expect(controller.getSnapshot().status).toBe('idle')
    expect(controller.getSnapshot().etag).toBeNull()
  })
})
