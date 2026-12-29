import type { ReactNode } from 'react'

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react'
import store from 'store'
import dayjs from 'dayjs'
import { FoodPreset, foodPresetData } from '@/constant/foodPresetData'
import {
  addToRecentFoods,
  DEFAULT_MAX_RECENT_FOODS,
} from '@/helpers/foodList'
import { createDocSyncController } from '@/lib/personal-sync'
import type { DocSyncController, DocSyncSnapshot } from '@/lib/personal-sync'
import {
  authClient,
  SYNC_APP_ID,
  SYNC_DOC_KEYS,
  syncClient,
  syncConfig,
} from '@/services/personalSync'
import {
  areDailyDocsEqual,
  areFoodsDocsEqual,
  buildDailySyncDocument,
  DEFAULT_TARGET_CALORIES,
  deriveInitialDailyUpdatedAt,
  EPOCH_ISO,
  FOOD_OVERRIDES_STORAGE_KEY,
  isFreshDailyState,
  mergeDailyDocuments,
  mergeFoodsDocuments,
  normalizeDailyData,
  normalizeFoodItem,
  normalizeRemoteDailyDoc,
  normalizeRemoteFoodsDoc,
  normalizeStoredFoodsDoc,
  normalizeTargetCalories,
  resolveFoodCatalog,
  SYNC_META_KEYS,
} from '@/services/caloriesSync'
import type {
  DailySyncData,
  DailySyncDocument,
  FoodsSyncDocument,
} from '@/services/caloriesSync'

export interface FoodDB extends FoodPreset {
  updatedAt?: string
}

export interface Settings {
  numberKeyboardPreview: boolean
  displayLatestUpdate: boolean
}

export type AggregateSyncStatus =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'pending'
  | 'offline-pending'
  | 'error'

export interface SyncState {
  status: AggregateSyncStatus
  isSyncing: boolean
  isDirty: boolean
  lastSyncedAt: string | null
  error: string | null
  syncNow: () => Promise<void>
}

interface ClearBackup {
  foods: FoodDB[]
  eatedList: string[]
  latestUpdate: string
}

const key = {
  targetCaloriesIntake: 'targetCaloriesIntake',
  foods: 'foods',
  eatedList: 'eatedList',
  recentFoods: 'recentFoods',
  settings: 'settings',
  latestUpdate: 'latestUpdate',
}

const defaultTargetCaloriesIntake = DEFAULT_TARGET_CALORIES

export const defaultSettings: Settings = {
  numberKeyboardPreview: true,
  displayLatestUpdate: true,
}

const BUNDLED_PRESET_IDS = new Set<string>(
  foodPresetData.map((preset) => preset.id)
)

const VISIBILITY_PULL_THROTTLE_MS = 10_000
const AUTO_PUSH_DEBOUNCE_MS = 1500

export const dbIsExists = () =>
  store.get(key.targetCaloriesIntake) != null &&
  store.get(key.foods) != null &&
  store.get(key.eatedList) != null &&
  store.get(key.recentFoods) != null &&
  store.get(key.settings) != null &&
  store.get(key.latestUpdate) != null

export const createDB = () => {
  if (store.get(key.targetCaloriesIntake) == null) {
    store.set(key.targetCaloriesIntake, defaultTargetCaloriesIntake)
  }
  if (store.get(key.foods) == null) {
    store.set(key.foods, [])
  }
  if (store.get(key.eatedList) == null) {
    store.set(key.eatedList, [])
  }
  if (store.get(key.recentFoods) == null) {
    store.set(key.recentFoods, [])
  }
  if (store.get(key.settings) == null) {
    store.set(key.settings, defaultSettings)
  }
  if (store.get(key.latestUpdate) == null) {
    store.set(key.latestUpdate, '')
  }
}

const readInitialDailyData = (): DailySyncData =>
  normalizeDailyData({
    targetCaloriesIntake: store.get(key.targetCaloriesIntake),
    foods: store.get(key.foods),
    eatedList: store.get(key.eatedList),
    recentFoods: store.get(key.recentFoods),
    latestUpdate: store.get(key.latestUpdate),
  })

const readInitialFoodsOverlay = (): FoodsSyncDocument =>
  normalizeStoredFoodsDoc(store.get(FOOD_OVERRIDES_STORAGE_KEY))

const persistDailyData = (data: DailySyncData) => {
  store.set(key.targetCaloriesIntake, data.targetCaloriesIntake)
  store.set(key.foods, data.foods)
  store.set(key.eatedList, data.eatedList)
  store.set(key.recentFoods, data.recentFoods)
  store.set(key.latestUpdate, data.latestUpdate)
}

const pickLatestTimestamp = (
  a: string | null,
  b: string | null
): string | null => {
  if (!a) return b
  if (!b) return a
  return Date.parse(a) >= Date.parse(b) ? a : b
}

const aggregateSyncSnapshots = (
  daily: DocSyncSnapshot,
  foods: DocSyncSnapshot
): Omit<SyncState, 'syncNow'> => {
  const isSyncing =
    daily.status === 'hydrating' ||
    daily.status === 'syncing' ||
    foods.status === 'hydrating' ||
    foods.status === 'syncing'

  const isDirty = daily.dirty || foods.dirty
  const error = daily.error ?? foods.error
  const lastSyncedAt = pickLatestTimestamp(
    daily.lastSyncedAt,
    foods.lastSyncedAt
  )

  let status: AggregateSyncStatus = 'idle'
  if (isSyncing) {
    status = 'syncing'
  } else if (daily.status === 'error' || foods.status === 'error') {
    status = 'error'
  } else if (daily.status === 'offline' || foods.status === 'offline') {
    status = 'offline-pending'
  } else if (daily.status === 'pending' || foods.status === 'pending') {
    status = 'pending'
  } else if (daily.status === 'synced' && foods.status === 'synced') {
    status = 'synced'
  }

  return {
    status,
    isSyncing,
    isDirty,
    lastSyncedAt,
    error,
  }
}

interface DBContextType {
  targetCaloriesIntake: number
  updateTargetCaloriesIntake: (kcal: number) => void
  foods: FoodDB[]
  addFood: (food: FoodDB) => void
  updateFood: (newValue: FoodDB) => void
  deleteFood: (id: string | string[], newFood?: FoodDB) => void
  eatedList: string[]
  toggleEatedList: (id: string) => void
  recentFoods: FoodDB[]
  clearAllFoods: VoidFunction
  canUndoClear: boolean
  undoClearAllFoods: VoidFunction
  getTotalCaloriesIntake: () => number
  settings: Settings
  updateSettings: (newSettings: Settings) => void
  restoreSettings: VoidFunction
  latestUpdate: string
  foodCatalog: FoodPreset[]
  sync: SyncState
}

const DBContext = createContext<DBContextType>(null!)

export function DBProvider({ children }: { children: ReactNode }) {
  const initialDailyRef = useRef<DailySyncData | null>(null)
  if (initialDailyRef.current === null) {
    initialDailyRef.current = readInitialDailyData()
  }

  const initialFoodsOverlayRef = useRef<FoodsSyncDocument | null>(null)
  if (initialFoodsOverlayRef.current === null) {
    initialFoodsOverlayRef.current = readInitialFoodsOverlay()
  }

  const [targetCaloriesIntake, setTargetCaloriesIntake] = useState<number>(
    initialDailyRef.current.targetCaloriesIntake
  )
  const [foods, setFoods] = useState<FoodDB[]>(initialDailyRef.current.foods)
  const [eatedList, setEatedList] = useState<string[]>(
    initialDailyRef.current.eatedList
  )
  const [recentFoods, setRecentFoods] = useState<FoodDB[]>(
    initialDailyRef.current.recentFoods
  )
  const [settings, setSettings] = useState<Settings>(
    store.get(key.settings) || defaultSettings
  )
  const [latestUpdate, setLatestUpdate] = useState<string>(
    initialDailyRef.current.latestUpdate
  )
  const [clearBackup, setClearBackup] = useState<ClearBackup | null>(null)
  const [foodsOverlay, setFoodsOverlay] = useState<FoodsSyncDocument>(
    initialFoodsOverlayRef.current
  )

  const dailyRef = useRef<DailySyncData>(initialDailyRef.current)
  const foodsOverlayRef = useRef<FoodsSyncDocument>(
    initialFoodsOverlayRef.current
  )

  const dailyControllerRef = useRef<DocSyncController | null>(null)
  const foodsControllerRef = useRef<DocSyncController | null>(null)

  const applyRemoteDaily = useCallback((doc: DailySyncDocument) => {
    const normalized = normalizeDailyData(doc)
    dailyRef.current = normalized
    persistDailyData(normalized)

    setTargetCaloriesIntake(normalized.targetCaloriesIntake)
    setFoods(normalized.foods)
    setEatedList(normalized.eatedList)
    setRecentFoods(normalized.recentFoods)
    setLatestUpdate(normalized.latestUpdate)
    setClearBackup(null)
  }, [])

  const applyRemoteFoods = useCallback((doc: FoodsSyncDocument) => {
    const normalized = normalizeStoredFoodsDoc(doc)
    foodsOverlayRef.current = normalized
    store.set(FOOD_OVERRIDES_STORAGE_KEY, normalized)
    setFoodsOverlay(normalized)
  }, [])

  const [syncMetaState, setSyncMetaState] = useState<
    Omit<SyncState, 'syncNow'>
  >({
    status: 'idle',
    isSyncing: false,
    isDirty: false,
    lastSyncedAt: null,
    error: null,
  })

  useEffect(() => {
    const isSignedIn = () =>
      syncConfig.isConfigured && authClient.getSession() !== null

    const dailyController = createDocSyncController<DailySyncDocument>({
      client: syncClient,
      appId: SYNC_APP_ID,
      docKey: SYNC_DOC_KEYS.daily,
      metaStorageKey: SYNC_META_KEYS.daily,
      debounceMs: AUTO_PUSH_DEBOUNCE_MS,
      isSignedIn,
      getInitialLocalUpdatedAt: () =>
        deriveInitialDailyUpdatedAt(dailyRef.current),
      getLocalDoc: (meta) =>
        buildDailySyncDocument(dailyRef.current, meta.localUpdatedAt),
      applyRemoteDoc: applyRemoteDaily,
      normalizeRemoteDoc: normalizeRemoteDailyDoc,
      merge: mergeDailyDocuments,
      isEqual: areDailyDocsEqual,
      getDocUpdatedAt: (doc) => doc.updatedAt,
      shouldSeedOnNotFound: (localDoc, meta) =>
        meta.dirty || !isFreshDailyState(localDoc),
    })

    const foodsController = createDocSyncController<FoodsSyncDocument>({
      client: syncClient,
      appId: SYNC_APP_ID,
      docKey: SYNC_DOC_KEYS.foods,
      metaStorageKey: SYNC_META_KEYS.foods,
      debounceMs: AUTO_PUSH_DEBOUNCE_MS,
      isSignedIn,
      getInitialLocalUpdatedAt: () => EPOCH_ISO,
      getLocalDoc: () => normalizeStoredFoodsDoc(foodsOverlayRef.current),
      applyRemoteDoc: applyRemoteFoods,
      normalizeRemoteDoc: normalizeRemoteFoodsDoc,
      merge: (local, remote) =>
        mergeFoodsDocuments(local, remote, BUNDLED_PRESET_IDS),
      isEqual: areFoodsDocsEqual,
      shouldSeedOnNotFound: (localDoc) => localDoc.items.length > 0,
    })

    dailyControllerRef.current = dailyController
    foodsControllerRef.current = foodsController

    const updateAggregatedState = () => {
      setSyncMetaState(
        aggregateSyncSnapshots(
          dailyController.getSnapshot(),
          foodsController.getSnapshot()
        )
      )
    }

    const unsubDaily = dailyController.subscribe(updateAggregatedState)
    const unsubFoods = foodsController.subscribe(updateAggregatedState)
    updateAggregatedState()

    if (isSignedIn()) {
      void Promise.all([dailyController.hydrate(), foodsController.hydrate()])
    }

    const unsubAuth = authClient.subscribe((nextSession) => {
      if (nextSession && syncConfig.isConfigured) {
        void Promise.all([
          dailyController.handleSignIn(),
          foodsController.handleSignIn(),
        ])
      } else {
        dailyController.handleSignOut()
        foodsController.handleSignOut()
      }
    })

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void Promise.all([
          dailyController.pullIfStale(VISIBILITY_PULL_THROTTLE_MS),
          foodsController.pullIfStale(VISIBILITY_PULL_THROTTLE_MS),
        ])
      }
    }

    const handleOnline = () => {
      void Promise.all([
        dailyController.handleOnline(),
        foodsController.handleOnline(),
      ])
    }

    const handleOffline = () => {
      dailyController.handleOffline()
      foodsController.handleOffline()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      unsubAuth()
      unsubDaily()
      unsubFoods()
      dailyController.dispose()
      foodsController.dispose()
      dailyControllerRef.current = null
      foodsControllerRef.current = null
    }
  }, [applyRemoteDaily, applyRemoteFoods])

  const commitDailyMutation = useCallback((nextData: DailySyncData) => {
    const normalized = normalizeDailyData(nextData)
    dailyRef.current = normalized
    persistDailyData(normalized)

    setTargetCaloriesIntake(normalized.targetCaloriesIntake)
    setFoods(normalized.foods)
    setEatedList(normalized.eatedList)
    setRecentFoods(normalized.recentFoods)
    setLatestUpdate(normalized.latestUpdate)

    dailyControllerRef.current?.notifyLocalChange()
  }, [])

  const getCurrentTime = () => dayjs().format()

  const updateTargetCaloriesIntake = useCallback(
    (kcal: number) => {
      const normalizedKcal = normalizeTargetCalories(kcal)
      commitDailyMutation({
        ...dailyRef.current,
        targetCaloriesIntake: normalizedKcal,
      })
    },
    [commitDailyMutation]
  )

  const addFood = useCallback(
    (food: FoodDB) => {
      const normalizedFood = normalizeFoodItem(food)
      if (!normalizedFood) {
        return
      }
      const current = dailyRef.current
      const newFoods = current.foods.concat([normalizedFood])
      const newRecentFoods = addToRecentFoods(
        current.recentFoods,
        normalizedFood,
        DEFAULT_MAX_RECENT_FOODS
      )

      setClearBackup(null)
      commitDailyMutation({
        ...current,
        foods: newFoods,
        recentFoods: newRecentFoods,
        latestUpdate: getCurrentTime(),
      })
    },
    [commitDailyMutation]
  )

  const updateFood = useCallback(
    (newFood: FoodDB) => {
      const normalizedFood = normalizeFoodItem(newFood)
      if (!normalizedFood) {
        return
      }
      const current = dailyRef.current
      const currentTime = getCurrentTime()
      const updatedFoods = current.foods.map((food) =>
        food.id === normalizedFood.id
          ? {
              ...normalizedFood,
              updatedAt: currentTime,
            }
          : food
      )

      commitDailyMutation({
        ...current,
        foods: updatedFoods,
        latestUpdate: currentTime,
      })
    },
    [commitDailyMutation]
  )

  const deleteFood = useCallback(
    (id: string | string[], newFood?: FoodDB) => {
      const current = dailyRef.current
      const idsToDelete = new Set(Array.isArray(id) ? id : [id])

      const newFoods = current.foods.filter((food) => !idsToDelete.has(food.id))
      const newEatedList = current.eatedList.filter((i) => !idsToDelete.has(i))

      if (newFood) {
        const normalizedNewFood = normalizeFoodItem(newFood)
        if (normalizedNewFood) {
          newFoods.push(normalizedNewFood)
        }
      }

      commitDailyMutation({
        ...current,
        foods: newFoods,
        eatedList: newEatedList,
        latestUpdate: getCurrentTime(),
      })
    },
    [commitDailyMutation]
  )

  const toggleEatedList = useCallback(
    (id: string) => {
      const current = dailyRef.current
      const newEatedList = current.eatedList.includes(id)
        ? current.eatedList.filter((i) => i !== id)
        : current.eatedList.concat([id])

      commitDailyMutation({
        ...current,
        eatedList: newEatedList,
      })
    },
    [commitDailyMutation]
  )

  const getTotalCaloriesIntake = useCallback(() => {
    let result = 0

    foods.forEach((food) => {
      result += food.kcal * food.multiplier
    })

    return result
  }, [foods])

  const clearAllFoods = useCallback(() => {
    const current = dailyRef.current
    if (current.foods.length > 0) {
      setClearBackup({
        foods: current.foods,
        eatedList: current.eatedList,
        latestUpdate: current.latestUpdate,
      })
    }

    commitDailyMutation({
      ...current,
      foods: [],
      eatedList: [],
      latestUpdate: '',
    })
  }, [commitDailyMutation])

  const undoClearAllFoods = useCallback(() => {
    if (!clearBackup) {
      return
    }

    const current = dailyRef.current
    const backup = clearBackup
    setClearBackup(null)

    commitDailyMutation({
      ...current,
      foods: backup.foods,
      eatedList: backup.eatedList,
      latestUpdate: backup.latestUpdate,
    })
  }, [clearBackup, commitDailyMutation])

  const updateSettings = useCallback((newSettings: Settings) => {
    store.set(key.settings, newSettings)
    setSettings(newSettings)
  }, [])

  const restoreSettings = useCallback(() => {
    store.set(key.settings, defaultSettings)
    setSettings(defaultSettings)
  }, [])

  const syncNow = useCallback(async () => {
    const tasks: Promise<void>[] = []
    if (dailyControllerRef.current) {
      tasks.push(dailyControllerRef.current.syncNow())
    }
    if (foodsControllerRef.current) {
      tasks.push(foodsControllerRef.current.syncNow())
    }
    await Promise.all(tasks)
  }, [])

  const sync = useMemo<SyncState>(
    () => ({
      ...syncMetaState,
      syncNow,
    }),
    [syncMetaState, syncNow]
  )

  const foodCatalog = useMemo(
    () => resolveFoodCatalog(foodPresetData, foodsOverlay),
    [foodsOverlay]
  )

  const value = useMemo<DBContextType>(
    () => ({
      targetCaloriesIntake,
      updateTargetCaloriesIntake,
      foods,
      addFood,
      updateFood,
      deleteFood,
      eatedList,
      toggleEatedList,
      recentFoods,
      getTotalCaloriesIntake,
      clearAllFoods,
      canUndoClear: clearBackup !== null,
      undoClearAllFoods,
      settings,
      updateSettings,
      restoreSettings,
      latestUpdate,
      foodCatalog,
      sync,
    }),
    [
      targetCaloriesIntake,
      updateTargetCaloriesIntake,
      foods,
      addFood,
      updateFood,
      deleteFood,
      eatedList,
      toggleEatedList,
      recentFoods,
      getTotalCaloriesIntake,
      clearAllFoods,
      clearBackup,
      undoClearAllFoods,
      settings,
      updateSettings,
      restoreSettings,
      latestUpdate,
      foodCatalog,
      sync,
    ]
  )

  return <DBContext.Provider value={value}>{children}</DBContext.Provider>
}

export default function useDB() {
  return useContext(DBContext)
}
