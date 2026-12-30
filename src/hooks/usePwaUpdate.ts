import { useCallback, useEffect, useRef, useState } from 'react'
import { Workbox } from 'workbox-window'

import useDB from '@/hooks/useDB'
import { authClient, syncConfig } from '@/services/personalSync'
import {
  applyWaitingServiceWorker,
  createUpdateCheckScheduler,
  flushSyncBeforeReload,
  UPDATE_CHECK_COOLDOWN_MS,
  UPDATE_CHECK_INTERVAL_MS,
} from '@/pwa/pwaUpdate'

export interface PwaUpdateState {
  updateAvailable: boolean
  isUpdating: boolean
  applyUpdate: () => Promise<void>
  dismissUpdate: () => void
}

const canRegisterServiceWorker = (): boolean =>
  Boolean(
    import.meta.env.PROD &&
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator
  )

export const usePwaUpdate = (): PwaUpdateState => {
  const { sync } = useDB()
  const [updateAvailable, setUpdateAvailable] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)
  const workboxRef = useRef<Workbox | null>(null)
  const cancelFallbackRef = useRef<(() => void) | null>(null)
  const syncRef = useRef(sync)

  syncRef.current = sync

  useEffect(() => {
    if (!canRegisterServiceWorker()) {
      return
    }

    const wb = new Workbox('/sw.js', { scope: '/' })
    workboxRef.current = wb

    const handleWaiting = () => {
      setUpdateAvailable(true)
    }

    wb.addEventListener('waiting', handleWaiting)

    const scheduler = createUpdateCheckScheduler({
      checkForUpdate: () => wb.update(),
      isOnline: () => navigator.onLine,
      cooldownMs: UPDATE_CHECK_COOLDOWN_MS,
    })

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void scheduler.checkIfDue()
      }
    }

    const intervalId = window.setInterval(() => {
      void scheduler.checkIfDue(true)
    }, UPDATE_CHECK_INTERVAL_MS)

    document.addEventListener('visibilitychange', handleVisibilityChange)

    void wb.register().catch(() => {
      // Registration failures should not disrupt offline app usage.
    })

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.clearInterval(intervalId)
      cancelFallbackRef.current?.()
      cancelFallbackRef.current = null
      workboxRef.current = null
    }
  }, [])

  const applyUpdate = useCallback(async () => {
    const wb = workboxRef.current
    if (!wb || isUpdating) {
      return
    }

    setIsUpdating(true)
    const currentSync = syncRef.current
    const isSignedIn =
      syncConfig.isConfigured && authClient.getSession() !== null

    await flushSyncBeforeReload({
      isSignedIn,
      isDirty: currentSync.isDirty || currentSync.isSyncing,
      isOnline: typeof navigator !== 'undefined' ? navigator.onLine : false,
      syncNow: currentSync.syncNow,
    })

    cancelFallbackRef.current?.()
    cancelFallbackRef.current = applyWaitingServiceWorker(wb, () => {
      window.location.reload()
    })
  }, [isUpdating])

  const dismissUpdate = useCallback(() => {
    if (!isUpdating) {
      setUpdateAvailable(false)
    }
  }, [isUpdating])

  return {
    updateAvailable,
    isUpdating,
    applyUpdate,
    dismissUpdate,
  }
}
