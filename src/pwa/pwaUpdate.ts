export const UPDATE_CHECK_COOLDOWN_MS = 5 * 60 * 1000
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000
export const SYNC_FLUSH_TIMEOUT_MS = 3_000
export const RELOAD_FALLBACK_TIMEOUT_MS = 2_500

export interface FlushSyncOptions {
  isSignedIn: boolean
  isDirty: boolean
  isOnline: boolean
  syncNow: () => Promise<void>
  timeoutMs?: number
}

export const flushSyncBeforeReload = async ({
  isSignedIn,
  isDirty,
  isOnline,
  syncNow,
  timeoutMs = SYNC_FLUSH_TIMEOUT_MS,
}: FlushSyncOptions): Promise<void> => {
  if (!isSignedIn || !isDirty || !isOnline) {
    return
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const syncTask = Promise.resolve()
    .then(() => syncNow())
    .catch(() => undefined)

  const timeoutTask = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs)
  })

  try {
    await Promise.race([syncTask, timeoutTask])
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}

export interface UpdateCheckSchedulerOptions {
  checkForUpdate: () => Promise<unknown>
  isOnline: () => boolean
  now?: () => number
  cooldownMs?: number
}

export interface UpdateCheckScheduler {
  checkIfDue: (force?: boolean) => Promise<void>
}

export const createUpdateCheckScheduler = ({
  checkForUpdate,
  isOnline,
  now = () => Date.now(),
  cooldownMs = UPDATE_CHECK_COOLDOWN_MS,
}: UpdateCheckSchedulerOptions): UpdateCheckScheduler => {
  let lastCheckAt = now()

  const checkIfDue = async (force = false): Promise<void> => {
    if (!isOnline()) {
      return
    }

    const currentTime = now()
    if (!force && currentTime - lastCheckAt < cooldownMs) {
      return
    }

    lastCheckAt = currentTime
    try {
      await checkForUpdate()
    } catch {
      // Ignore transient network errors during background update checks.
    }
  }

  return { checkIfDue }
}

export interface WorkboxUpdateTarget {
  addEventListener: (event: 'controlling', listener: () => void) => void
  messageSkipWaiting: () => void
}

export const applyWaitingServiceWorker = (
  wb: WorkboxUpdateTarget,
  reload: () => void,
  fallbackTimeoutMs = RELOAD_FALLBACK_TIMEOUT_MS
): (() => void) => {
  let hasReloaded = false
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined

  const triggerReload = () => {
    if (hasReloaded) {
      return
    }
    hasReloaded = true
    if (fallbackTimer !== undefined) {
      clearTimeout(fallbackTimer)
      fallbackTimer = undefined
    }
    reload()
  }

  wb.addEventListener('controlling', triggerReload)
  wb.messageSkipWaiting()
  fallbackTimer = setTimeout(triggerReload, fallbackTimeoutMs)

  return () => {
    if (fallbackTimer !== undefined) {
      clearTimeout(fallbackTimer)
      fallbackTimer = undefined
    }
  }
}
