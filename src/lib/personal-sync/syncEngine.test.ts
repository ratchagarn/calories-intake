import { describe, expect, it, vi } from 'vitest'

import type { SyncClient } from './syncClient'
import {
  getActiveItems,
  mergeLwwItems,
  pruneTombstones,
  pushWithConflictResolution,
} from './syncEngine'
import type { SyncableItem } from './types'

interface TestDoc {
  items: TestItem[]
}

interface TestItem extends SyncableItem {
  name: string
}

const createMockClient = (
  overrides: Partial<SyncClient> = {}
): SyncClient => ({
  pull: vi.fn(),
  push: vi.fn(),
  ...overrides,
})

describe('pushWithConflictResolution', () => {
  it('succeeds on the first attempt without conflict', async () => {
    const push = vi.fn().mockResolvedValue({
      status: 'ok',
      etag: '"v2"',
      updatedAt: 1766920001000,
    })
    const pull = vi.fn()
    const client = createMockClient({ push, pull })

    const outcome = await pushWithConflictResolution<TestDoc>({
      client,
      appId: 'calories-intake',
      docKey: 'foods',
      localData: {
        items: [{ id: '1', name: 'Egg', updatedAt: '2026-12-28T10:00:00.000Z' }],
      },
      etag: '"v1"',
      merge: (local, remote) => ({
        items: mergeLwwItems(local.items, remote.items),
      }),
    })

    expect(outcome).toEqual({
      status: 'ok',
      data: {
        items: [{ id: '1', name: 'Egg', updatedAt: '2026-12-28T10:00:00.000Z' }],
      },
      etag: '"v2"',
      updatedAt: 1766920001000,
      attempts: 1,
      hadConflict: false,
    })
    expect(pull).not.toHaveBeenCalled()
  })

  it('re-pulls without If-None-Match, merges, and retries push on 412', async () => {
    const push = vi
      .fn()
      .mockResolvedValueOnce({ status: 'conflict' })
      .mockResolvedValueOnce({
        status: 'ok',
        etag: '"v3"',
        updatedAt: 1766920002000,
      })
    const pull = vi.fn().mockResolvedValueOnce({
      status: 'updated',
      etag: '"v2"',
      data: {
        items: [{ id: '2', name: 'Rice', updatedAt: '2026-12-28T10:01:00.000Z' }],
      },
    })
    const client = createMockClient({ push, pull })

    const localData: TestDoc = {
      items: [{ id: '1', name: 'Egg', updatedAt: '2026-12-28T10:00:00.000Z' }],
    }

    const outcome = await pushWithConflictResolution<TestDoc>({
      client,
      appId: 'calories-intake',
      docKey: 'foods',
      localData,
      etag: '"v1"',
      merge: (local, remote) => ({
        items: mergeLwwItems(local.items, remote.items),
      }),
    })

    expect(pull).toHaveBeenCalledWith('calories-intake', 'foods', {
      signal: undefined,
    })
    expect(push).toHaveBeenNthCalledWith(
      2,
      'calories-intake',
      'foods',
      {
        items: [
          { id: '1', name: 'Egg', updatedAt: '2026-12-28T10:00:00.000Z' },
          { id: '2', name: 'Rice', updatedAt: '2026-12-28T10:01:00.000Z' },
        ],
      },
      { etag: '"v2"', signal: undefined }
    )
    expect(outcome).toEqual({
      status: 'ok',
      data: {
        items: [
          { id: '1', name: 'Egg', updatedAt: '2026-12-28T10:00:00.000Z' },
          { id: '2', name: 'Rice', updatedAt: '2026-12-28T10:01:00.000Z' },
        ],
      },
      etag: '"v3"',
      updatedAt: 1766920002000,
      attempts: 2,
      hadConflict: true,
    })
  })

  it('returns conflict-exhausted after maxRetries conflicts', async () => {
    const push = vi.fn().mockResolvedValue({ status: 'conflict' })
    const pull = vi.fn().mockResolvedValue({
      status: 'updated',
      etag: '"v-remote"',
      data: { items: [] },
    })
    const client = createMockClient({ push, pull })

    const outcome = await pushWithConflictResolution<TestDoc>({
      client,
      appId: 'calories-intake',
      docKey: 'foods',
      localData: { items: [] },
      etag: '"v1"',
      merge: (local) => local,
      maxRetries: 3,
    })

    expect(push).toHaveBeenCalledTimes(4)
    expect(pull).toHaveBeenCalledTimes(3)
    expect(outcome).toEqual({
      status: 'conflict-exhausted',
      lastRemoteData: { items: [] },
      lastRemoteEtag: '"v-remote"',
      attempts: 4,
    })
  })

  it('retries push without If-Match when re-pull returns not-found', async () => {
    const push = vi
      .fn()
      .mockResolvedValueOnce({ status: 'conflict' })
      .mockResolvedValueOnce({
        status: 'ok',
        etag: '"v1-new"',
        updatedAt: 1766920003000,
      })
    const pull = vi.fn().mockResolvedValueOnce({ status: 'not-found' })
    const client = createMockClient({ push, pull })

    const outcome = await pushWithConflictResolution<TestDoc>({
      client,
      appId: 'calories-intake',
      docKey: 'foods',
      localData: { items: [] },
      etag: '"v1-old"',
      merge: (local) => local,
    })

    expect(push).toHaveBeenNthCalledWith(
      2,
      'calories-intake',
      'foods',
      { items: [] },
      { etag: null, signal: undefined }
    )
    expect(outcome.status).toBe('ok')
  })

  it('aborts immediately on unauthorized, payload-too-large, or error', async () => {
    const unauthClient = createMockClient({
      push: vi.fn().mockResolvedValue({ status: 'unauthorized' }),
    })
    expect(
      await pushWithConflictResolution({
        client: unauthClient,
        appId: 'a',
        docKey: 'd',
        localData: { items: [] },
        merge: (l) => l,
      })
    ).toEqual({ status: 'unauthorized' })

    const largeClient = createMockClient({
      push: vi.fn().mockResolvedValue({ status: 'payload-too-large' }),
    })
    expect(
      await pushWithConflictResolution({
        client: largeClient,
        appId: 'a',
        docKey: 'd',
        localData: { items: [] },
        merge: (l) => l,
      })
    ).toEqual({ status: 'payload-too-large' })

    const pullErrorClient = createMockClient({
      push: vi.fn().mockResolvedValue({ status: 'conflict' }),
      pull: vi
        .fn()
        .mockResolvedValue({ status: 'error', message: 'net fail' }),
    })
    expect(
      await pushWithConflictResolution({
        client: pullErrorClient,
        appId: 'a',
        docKey: 'd',
        localData: { items: [] },
        merge: (l) => l,
      })
    ).toEqual({ status: 'error', message: 'net fail', httpStatus: undefined })
  })
})

describe('mergeLwwItems', () => {
  it('retains disjoint items from both local and remote', () => {
    const local: TestItem[] = [
      { id: '1', name: 'Local', updatedAt: '2026-12-28T10:00:00.000Z' },
    ]
    const remote: TestItem[] = [
      { id: '2', name: 'Remote', updatedAt: '2026-12-28T10:00:00.000Z' },
    ]

    expect(mergeLwwItems(local, remote)).toEqual([local[0], remote[0]])
  })

  it('picks newer timestamp across mixed timezone offsets', () => {
    // 17:05+07:00 === 10:05Z (newer than 10:00Z)
    const local: TestItem[] = [
      { id: '1', name: 'Older UTC', updatedAt: '2026-12-28T10:00:00.000Z' },
    ]
    const remote: TestItem[] = [
      { id: '1', name: 'Newer BKK', updatedAt: '2026-12-28T17:05:00.000+07:00' },
    ]

    expect(mergeLwwItems(local, remote)).toEqual([remote[0]])
  })

  it('lets a newer tombstone beat an older active item', () => {
    const local: TestItem[] = [
      { id: '1', name: 'Active', updatedAt: '2026-12-28T10:00:00.000Z' },
    ]
    const remote: TestItem[] = [
      {
        id: '1',
        name: 'Active',
        updatedAt: '2026-12-28T10:05:00.000Z',
        deletedAt: '2026-12-28T10:05:00.000Z',
      },
    ]

    const merged = mergeLwwItems(local, remote)
    expect(merged[0].deletedAt).toBe('2026-12-28T10:05:00.000Z')
    expect(getActiveItems(merged)).toEqual([])
  })

  it('lets a newer active item resurrect an older tombstone', () => {
    const local: TestItem[] = [
      {
        id: '1',
        name: 'Deleted',
        updatedAt: '2026-12-28T10:00:00.000Z',
        deletedAt: '2026-12-28T10:00:00.000Z',
      },
    ]
    const remote: TestItem[] = [
      { id: '1', name: 'Resurrected', updatedAt: '2026-12-28T10:10:00.000Z' },
    ]

    const merged = mergeLwwItems(local, remote)
    expect(merged).toEqual([remote[0]])
    expect(getActiveItems(merged)).toEqual([remote[0]])
  })

  it('breaks exact timestamp ties with tombstone priority and tieBreaker option', () => {
    const ts = '2026-12-28T10:00:00.000Z'
    const active: TestItem = { id: '1', name: 'Active', updatedAt: ts }
    const deleted: TestItem = {
      id: '1',
      name: 'Active',
      updatedAt: ts,
      deletedAt: ts,
    }

    expect(mergeLwwItems([active], [deleted])).toEqual([deleted])
    expect(mergeLwwItems([deleted], [active])).toEqual([deleted])

    const localEdited: TestItem = { id: '2', name: 'Local', updatedAt: ts }
    const remoteEdited: TestItem = { id: '2', name: 'Remote', updatedAt: ts }

    expect(mergeLwwItems([localEdited], [remoteEdited])).toEqual([remoteEdited])
    expect(
      mergeLwwItems([localEdited], [remoteEdited], { tieBreaker: 'local' })
    ).toEqual([localEdited])
  })

  it('prunes only tombstones older than maxAgeMs', () => {
    const nowMs = Date.parse('2026-12-28T12:00:00.000Z')
    const oneDayMs = 24 * 60 * 60 * 1000
    const items: TestItem[] = [
      { id: '1', name: 'Active', updatedAt: '2026-01-01T00:00:00.000Z' },
      {
        id: '2',
        name: 'Recent Deleted',
        updatedAt: '2026-12-28T06:00:00.000Z',
        deletedAt: '2026-12-28T06:00:00.000Z',
      },
      {
        id: '3',
        name: 'Expired Deleted',
        updatedAt: '2026-12-20T00:00:00.000Z',
        deletedAt: '2026-12-20T00:00:00.000Z',
      },
    ]

    expect(pruneTombstones(items, oneDayMs, nowMs).map((i) => i.id)).toEqual([
      '1',
      '2',
    ])
  })
})
