import type { FoodPreset, FoodState } from '@/constant/foodPresetData'
import { DEFAULT_MAX_RECENT_FOODS } from '@/helpers/foodList'
import type { FoodDB } from '@/hooks/useDB'
import { mergeLwwItems } from '@/lib/personal-sync'
import type { SyncableItem } from '@/lib/personal-sync'

export const DAILY_SCHEMA_VERSION = 1 as const
export const FOODS_SCHEMA_VERSION = 1 as const
export const EPOCH_ISO = '1970-01-01T00:00:00.000Z'
export const DEFAULT_TARGET_CALORIES = 2000
export const FOODS_TOMBSTONE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export const SYNC_META_KEYS = {
  daily: 'personal_sync_meta_daily',
  foods: 'personal_sync_meta_foods',
} as const

export const FOOD_OVERRIDES_STORAGE_KEY = 'foodOverrides'

export interface DailySyncData {
  targetCaloriesIntake: number
  foods: FoodDB[]
  eatedList: string[]
  recentFoods: FoodDB[]
  latestUpdate: string
}

export interface DailySyncDocument extends DailySyncData {
  schemaVersion: typeof DAILY_SCHEMA_VERSION
  updatedAt: string
}

export interface ActiveFoodOverlayItem extends FoodPreset, SyncableItem {
  deletedAt?: undefined
}

export interface DeletedFoodOverlayItem
  extends Partial<FoodPreset>,
    SyncableItem {
  id: string
  updatedAt: string
  deletedAt: string
}

export type FoodOverlayItem = ActiveFoodOverlayItem | DeletedFoodOverlayItem

export interface FoodsSyncDocument {
  schemaVersion: typeof FOODS_SCHEMA_VERSION
  items: FoodOverlayItem[]
}

const VALID_FOOD_STATES = new Set<FoodState>(['RAW', 'COOKED', 'UNKNOWN'])

const toFiniteNumber = (value: unknown, fallback: number): number => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }
  return fallback
}

const toNonNegativeNumber = (value: unknown, fallback: number): number => {
  const num = toFiniteNumber(value, fallback)
  return num >= 0 ? num : fallback
}

const normalizeFoodState = (value: unknown): FoodState =>
  typeof value === 'string' && VALID_FOOD_STATES.has(value as FoodState)
    ? (value as FoodState)
    : 'UNKNOWN'

export const normalizeTargetCalories = (value: unknown): number =>
  toNonNegativeNumber(value, DEFAULT_TARGET_CALORIES)

export const normalizeFoodItem = (raw: unknown): FoodDB | null => {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const record = raw as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  const name = typeof record.name === 'string' ? record.name : ''

  if (!id || !name) {
    return null
  }

  const normalized: FoodDB = {
    id,
    name,
    qty: toNonNegativeNumber(record.qty, 0),
    unit: typeof record.unit === 'string' ? record.unit : '',
    state: normalizeFoodState(record.state),
    carb: toNonNegativeNumber(record.carb, 0),
    pro: toNonNegativeNumber(record.pro, 0),
    fat: toNonNegativeNumber(record.fat, 0),
    kcal: toNonNegativeNumber(record.kcal, 0),
    multiplier: toNonNegativeNumber(record.multiplier, 1),
  }

  if (typeof record.updatedAt === 'string' && record.updatedAt.length > 0) {
    normalized.updatedAt = record.updatedAt
  }

  return normalized
}

export const normalizeFoodList = (raw: unknown): FoodDB[] => {
  if (!Array.isArray(raw)) {
    return []
  }
  const result: FoodDB[] = []
  for (const item of raw) {
    const normalized = normalizeFoodItem(item)
    if (normalized) {
      result.push(normalized)
    }
  }
  return result
}

export const normalizeDailyData = (raw: Partial<DailySyncData>): DailySyncData => {
  const foods = normalizeFoodList(raw.foods)
  const foodIdSet = new Set(foods.map((food) => food.id))

  const eatedList: string[] = []
  const seenEatedIds = new Set<string>()
  if (Array.isArray(raw.eatedList)) {
    for (const id of raw.eatedList) {
      if (typeof id === 'string' && foodIdSet.has(id) && !seenEatedIds.has(id)) {
        seenEatedIds.add(id)
        eatedList.push(id)
      }
    }
  }

  const recentFoods = normalizeFoodList(raw.recentFoods).slice(
    0,
    DEFAULT_MAX_RECENT_FOODS
  )

  return {
    targetCaloriesIntake: normalizeTargetCalories(raw.targetCaloriesIntake),
    foods,
    eatedList,
    recentFoods,
    latestUpdate: typeof raw.latestUpdate === 'string' ? raw.latestUpdate : '',
  }
}

export const buildDailySyncDocument = (
  data: DailySyncData,
  updatedAt: string
): DailySyncDocument => {
  const normalized = normalizeDailyData(data)
  return {
    schemaVersion: DAILY_SCHEMA_VERSION,
    updatedAt,
    ...normalized,
  }
}

export const normalizeRemoteDailyDoc = (
  raw: unknown
): DailySyncDocument | null => {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const record = raw as Record<string, unknown>
  if (record.schemaVersion !== DAILY_SCHEMA_VERSION) {
    return null
  }
  if (
    typeof record.updatedAt !== 'string' ||
    Number.isNaN(Date.parse(record.updatedAt))
  ) {
    return null
  }

  return buildDailySyncDocument(
    {
      targetCaloriesIntake: record.targetCaloriesIntake as number,
      foods: record.foods as FoodDB[],
      eatedList: record.eatedList as string[],
      recentFoods: record.recentFoods as FoodDB[],
      latestUpdate: record.latestUpdate as string,
    },
    new Date(Date.parse(record.updatedAt)).toISOString()
  )
}

export const isFreshDailyState = (data: DailySyncData): boolean =>
  data.foods.length === 0 &&
  data.recentFoods.length === 0 &&
  data.targetCaloriesIntake === DEFAULT_TARGET_CALORIES &&
  data.latestUpdate === ''

export const deriveInitialDailyUpdatedAt = (
  data: DailySyncData,
  nowMs: number = Date.now()
): string => {
  const normalized = normalizeDailyData(data)
  if (isFreshDailyState(normalized)) {
    return EPOCH_ISO
  }

  if (normalized.latestUpdate) {
    const parsed = Date.parse(normalized.latestUpdate)
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString()
    }
  }

  return new Date(nowMs).toISOString()
}

export const mergeDailyDocuments = (
  local: DailySyncDocument,
  remote: DailySyncDocument
): DailySyncDocument => {
  const localTs = Date.parse(local.updatedAt)
  const remoteTs = Date.parse(remote.updatedAt)
  const safeLocalTs = Number.isNaN(localTs) ? 0 : localTs
  const safeRemoteTs = Number.isNaN(remoteTs) ? 0 : remoteTs

  if (safeLocalTs > safeRemoteTs) {
    return buildDailySyncDocument(local, new Date(safeLocalTs).toISOString())
  }

  return buildDailySyncDocument(remote, new Date(safeRemoteTs).toISOString())
}

const areFoodsEqual = (a: readonly FoodDB[], b: readonly FoodDB[]): boolean => {
  if (a.length !== b.length) {
    return false
  }
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]
    const right = b[i]
    if (
      left.id !== right.id ||
      left.name !== right.name ||
      left.qty !== right.qty ||
      left.unit !== right.unit ||
      left.state !== right.state ||
      left.carb !== right.carb ||
      left.pro !== right.pro ||
      left.fat !== right.fat ||
      left.kcal !== right.kcal ||
      left.multiplier !== right.multiplier ||
      (left.updatedAt ?? '') !== (right.updatedAt ?? '')
    ) {
      return false
    }
  }
  return true
}

export const areDailyDocsEqual = (
  a: DailySyncDocument,
  b: DailySyncDocument
): boolean => {
  if (
    a.schemaVersion !== b.schemaVersion ||
    a.updatedAt !== b.updatedAt ||
    a.targetCaloriesIntake !== b.targetCaloriesIntake ||
    a.latestUpdate !== b.latestUpdate ||
    a.eatedList.length !== b.eatedList.length
  ) {
    return false
  }

  for (let i = 0; i < a.eatedList.length; i += 1) {
    if (a.eatedList[i] !== b.eatedList[i]) {
      return false
    }
  }

  return (
    areFoodsEqual(a.foods, b.foods) &&
    areFoodsEqual(a.recentFoods, b.recentFoods)
  )
}

export const createEmptyFoodsSyncDocument = (): FoodsSyncDocument => ({
  schemaVersion: FOODS_SCHEMA_VERSION,
  items: [],
})

const normalizeFoodOverlayItem = (raw: unknown): FoodOverlayItem | null => {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const record = raw as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  const updatedAtRaw =
    typeof record.updatedAt === 'string' ? record.updatedAt : ''
  const updatedAtMs = Date.parse(updatedAtRaw)

  if (!id || Number.isNaN(updatedAtMs)) {
    return null
  }

  const updatedAt = new Date(updatedAtMs).toISOString()

  if (typeof record.deletedAt === 'string' && record.deletedAt.length > 0) {
    const deletedAtMs = Date.parse(record.deletedAt)
    if (Number.isNaN(deletedAtMs)) {
      return null
    }
    return {
      id,
      updatedAt,
      deletedAt: new Date(deletedAtMs).toISOString(),
    }
  }

  const baseFood = normalizeFoodItem(record)
  if (!baseFood) {
    return null
  }

  return {
    id: baseFood.id,
    name: baseFood.name,
    qty: baseFood.qty,
    unit: baseFood.unit,
    state: baseFood.state,
    carb: baseFood.carb,
    pro: baseFood.pro,
    fat: baseFood.fat,
    kcal: baseFood.kcal,
    multiplier: baseFood.multiplier,
    updatedAt,
  }
}

export const normalizeRemoteFoodsDoc = (
  raw: unknown
): FoodsSyncDocument | null => {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const record = raw as Record<string, unknown>
  if (record.schemaVersion !== FOODS_SCHEMA_VERSION) {
    return null
  }
  if (!Array.isArray(record.items)) {
    return null
  }

  const normalizedItems: FoodOverlayItem[] = []
  for (const item of record.items) {
    const normalized = normalizeFoodOverlayItem(item)
    if (normalized) {
      normalizedItems.push(normalized)
    }
  }

  return {
    schemaVersion: FOODS_SCHEMA_VERSION,
    items: mergeLwwItems([], normalizedItems),
  }
}

export const normalizeStoredFoodsDoc = (raw: unknown): FoodsSyncDocument =>
  normalizeRemoteFoodsDoc(raw) ?? createEmptyFoodsSyncDocument()

export const mergeFoodsDocuments = (
  local: FoodsSyncDocument,
  remote: FoodsSyncDocument,
  bundledPresetIds: ReadonlySet<string>,
  nowMs: number = Date.now(),
  tombstoneMaxAgeMs: number = FOODS_TOMBSTONE_MAX_AGE_MS
): FoodsSyncDocument => {
  const mergedItems = mergeLwwItems(local.items, remote.items)

  // Preserve tombstones for bundled presets indefinitely so hidden presets never resurrect;
  // prune expired tombstones only for user-created custom foods.
  const prunedItems = mergedItems.filter((item) => {
    if (!item.deletedAt) {
      return true
    }
    if (bundledPresetIds.has(item.id)) {
      return true
    }
    const deletedMs = Date.parse(item.deletedAt)
    if (Number.isNaN(deletedMs)) {
      return false
    }
    return nowMs - deletedMs <= tombstoneMaxAgeMs
  })

  return {
    schemaVersion: FOODS_SCHEMA_VERSION,
    items: prunedItems,
  }
}

export const areFoodsDocsEqual = (
  a: FoodsSyncDocument,
  b: FoodsSyncDocument
): boolean => {
  if (
    a.schemaVersion !== b.schemaVersion ||
    a.items.length !== b.items.length
  ) {
    return false
  }

  const sortById = (items: readonly FoodOverlayItem[]) =>
    [...items].sort((x, y) => x.id.localeCompare(y.id))

  const leftItems = sortById(a.items)
  const rightItems = sortById(b.items)

  for (let i = 0; i < leftItems.length; i += 1) {
    const left = leftItems[i]
    const right = rightItems[i]
    if (
      left.id !== right.id ||
      left.updatedAt !== right.updatedAt ||
      (left.deletedAt ?? '') !== (right.deletedAt ?? '')
    ) {
      return false
    }
    if (!left.deletedAt && !right.deletedAt) {
      if (
        left.name !== right.name ||
        left.qty !== right.qty ||
        left.unit !== right.unit ||
        left.state !== right.state ||
        left.carb !== right.carb ||
        left.pro !== right.pro ||
        left.fat !== right.fat ||
        left.kcal !== right.kcal ||
        left.multiplier !== right.multiplier
      ) {
        return false
      }
    }
  }

  return true
}

const isActiveOverlayItem = (
  item: FoodOverlayItem
): item is ActiveFoodOverlayItem => item.deletedAt === undefined

const toFoodPreset = (item: ActiveFoodOverlayItem): FoodPreset => ({
  id: item.id,
  name: item.name,
  qty: item.qty,
  unit: item.unit,
  state: item.state,
  carb: item.carb,
  pro: item.pro,
  fat: item.fat,
  kcal: item.kcal,
  multiplier: item.multiplier,
})

export const resolveFoodCatalog = (
  bundledPresets: readonly FoodPreset[],
  overlayDoc: FoodsSyncDocument
): FoodPreset[] => {
  if (overlayDoc.items.length === 0) {
    return [...bundledPresets]
  }

  const overlayMap = new Map<string, FoodOverlayItem>()
  for (const item of overlayDoc.items) {
    overlayMap.set(item.id, item)
  }

  const resolved: FoodPreset[] = []

  for (const preset of bundledPresets) {
    const override = overlayMap.get(preset.id)
    if (!override) {
      resolved.push(preset)
      continue
    }

    overlayMap.delete(preset.id)
    if (isActiveOverlayItem(override)) {
      resolved.push(toFoodPreset(override))
    }
  }

  for (const remaining of overlayMap.values()) {
    if (isActiveOverlayItem(remaining)) {
      resolved.push(toFoodPreset(remaining))
    }
  }

  return resolved
}
