import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyWaitingServiceWorker,
  createUpdateCheckScheduler,
  flushSyncBeforeReload,
  RELOAD_FALLBACK_TIMEOUT_MS,
  SYNC_FLUSH_TIMEOUT_MS,
  UPDATE_CHECK_COOLDOWN_MS,
} from './pwaUpdate'
import type { WorkboxUpdateTarget } from './pwaUpdate'

describe('flushSyncBeforeReload', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('skips sync when signed out, clean, or offline', async () => {
    const syncNow = vi.fn().mockResolvedValue(undefined)

    await flushSyncBeforeReload({
      isSignedIn: false,
      isDirty: true,
      isOnline: true,
      syncNow,
    })
    await flushSyncBeforeReload({
      isSignedIn: true,
      isDirty: false,
      isOnline: true,
      syncNow,
    })
    await flushSyncBeforeReload({
      isSignedIn: true,
      isDirty: true,
      isOnline: false,
      syncNow,
    })

    expect(syncNow).not.toHaveBeenCalled()
  })

  it('awaits syncNow when signed in, dirty, and online', async () => {
    let resolved = false
    const syncNow = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(() => {
            resolved = true
            resolve()
          }, 500)
        })
    )

    const promise = flushSyncBeforeReload({
      isSignedIn: true,
      isDirty: true,
      isOnline: true,
      syncNow,
    })

    await vi.advanceTimersByTimeAsync(500)
    await promise

    expect(syncNow).toHaveBeenCalledTimes(1)
    expect(resolved).toBe(true)
  })

  it('caps waiting at the timeout when syncNow hangs', async () => {
    const syncNow = vi.fn(() => new Promise<void>(() => undefined))

    let done = false
    const promise = flushSyncBeforeReload({
      isSignedIn: true,
      isDirty: true,
      isOnline: true,
      syncNow,
      timeoutMs: SYNC_FLUSH_TIMEOUT_MS,
    }).then(() => {
      done = true
    })

    await vi.advanceTimersByTimeAsync(SYNC_FLUSH_TIMEOUT_MS - 1)
    expect(done).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    await promise
    expect(done).toBe(true)
  })

  it('swallows syncNow rejections', async () => {
    const syncNow = vi.fn().mockRejectedValue(new Error('network down'))

    await expect(
      flushSyncBeforeReload({
        isSignedIn: true,
        isDirty: true,
        isOnline: true,
        syncNow,
      })
    ).resolves.toBeUndefined()
  })
})

describe('createUpdateCheckScheduler', () => {
  it('enforces cooldown between non-forced update checks', async () => {
    let currentTime = 1_000
    const checkForUpdate = vi.fn().mockResolvedValue(undefined)
    const scheduler = createUpdateCheckScheduler({
      checkForUpdate,
      isOnline: () => true,
      now: () => currentTime,
      cooldownMs: UPDATE_CHECK_COOLDOWN_MS,
    })

    currentTime += UPDATE_CHECK_COOLDOWN_MS - 1
    await scheduler.checkIfDue()
    expect(checkForUpdate).not.toHaveBeenCalled()

    currentTime += 1
    await scheduler.checkIfDue()
    expect(checkForUpdate).toHaveBeenCalledTimes(1)

    await scheduler.checkIfDue(true)
    expect(checkForUpdate).toHaveBeenCalledTimes(2)
  })

  it('skips checks while offline and ignores rejected update calls', async () => {
    let online = false
    const checkForUpdate = vi.fn().mockRejectedValue(new Error('offline'))
    const scheduler = createUpdateCheckScheduler({
      checkForUpdate,
      isOnline: () => online,
      cooldownMs: 0,
    })

    await scheduler.checkIfDue(true)
    expect(checkForUpdate).not.toHaveBeenCalled()

    online = true
    await expect(scheduler.checkIfDue(true)).resolves.toBeUndefined()
    expect(checkForUpdate).toHaveBeenCalledTimes(1)
  })
})

describe('applyWaitingServiceWorker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reloads once on controlling event and clears fallback timer', () => {
    let onControlling: (() => void) | undefined
    const wb: WorkboxUpdateTarget = {
      addEventListener: (_event, listener) => {
        onControlling = listener
      },
      messageSkipWaiting: vi.fn(),
    }
    const reload = vi.fn()

    applyWaitingServiceWorker(wb, reload, RELOAD_FALLBACK_TIMEOUT_MS)
    expect(wb.messageSkipWaiting).toHaveBeenCalledTimes(1)

    onControlling?.()
    onControlling?.()
    vi.advanceTimersByTime(RELOAD_FALLBACK_TIMEOUT_MS)

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('triggers fallback reload when controlling event never fires', () => {
    const wb: WorkboxUpdateTarget = {
      addEventListener: vi.fn(),
      messageSkipWaiting: vi.fn(),
    }
    const reload = vi.fn()

    applyWaitingServiceWorker(wb, reload, RELOAD_FALLBACK_TIMEOUT_MS)
    expect(reload).not.toHaveBeenCalled()

    vi.advanceTimersByTime(RELOAD_FALLBACK_TIMEOUT_MS)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
