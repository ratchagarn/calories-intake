import { describe, expect, it } from 'vitest'

import { createFoodPresetId } from '@/constant/foodPresetData'
import type { FoodPreset } from '@/constant/foodPresetData'
import { nextMonotonicIso } from '@/lib/personal-sync'
import {
  areDailyDocsEqual,
  areFoodsDocsEqual,
  buildDailySyncDocument,
  deriveInitialDailyUpdatedAt,
  EPOCH_ISO,
  FOODS_SCHEMA_VERSION,
  isFreshDailyState,
  mergeDailyDocuments,
  mergeFoodsDocuments,
  normalizeDailyData,
  normalizeRemoteDailyDoc,
  normalizeRemoteFoodsDoc,
  resolveFoodCatalog,
} from './caloriesSync'
import type { DailySyncData, FoodsSyncDocument } from './caloriesSync'

const makeFood = (id: string, name: string, overrides = {}) => ({
  id,
  name,
  qty: 100,
  unit: 'g',
  state: 'COOKED' as const,
  carb: 20,
  pro: 30,
  fat: 5,
  kcal: 245,
  multiplier: 1,
  ...overrides,
})

describe('daily sync migration & fresh-device detection', () => {
  it('treats default empty state as fresh device with EPOCH_ISO', () => {
    const fresh: DailySyncData = {
      targetCaloriesIntake: 2000,
      foods: [],
      eatedList: [],
      recentFoods: [],
      latestUpdate: '',
    }

    expect(isFreshDailyState(fresh)).toBe(true)
    expect(deriveInitialDailyUpdatedAt(fresh)).toBe(EPOCH_ISO)
  })

  it('derives UTC ISO from valid latestUpdate for existing local data', () => {
    const existing: DailySyncData = {
      targetCaloriesIntake: 2000,
      foods: [makeFood('f1', 'Chicken')],
      eatedList: [],
      recentFoods: [],
      latestUpdate: '2026-12-29T09:00:00+07:00',
    }

    expect(isFreshDailyState(existing)).toBe(false)
    expect(deriveInitialDailyUpdatedAt(existing)).toBe(
      '2026-12-29T02:00:00.000Z'
    )
  })

  it('falls back to current UTC ISO when existing local data has empty latestUpdate', () => {
    const nowMs = Date.parse('2026-12-29T03:00:00.000Z')
    const customizedTarget: DailySyncData = {
      targetCaloriesIntake: 1800,
      foods: [],
      eatedList: [],
      recentFoods: [],
      latestUpdate: '',
    }

    expect(isFreshDailyState(customizedTarget)).toBe(false)
    expect(deriveInitialDailyUpdatedAt(customizedTarget, nowMs)).toBe(
      '2026-12-29T03:00:00.000Z'
    )
  })
})

describe('daily merge & clearAllFoods monotonic updatedAt', () => {
  it('lets a cleared day with newer monotonic updatedAt beat an older non-empty remote day', () => {
    const olderNonEmpty = buildDailySyncDocument(
      {
        targetCaloriesIntake: 2000,
        foods: [makeFood('f1', 'Rice')],
        eatedList: ['f1'],
        recentFoods: [makeFood('f1', 'Rice')],
        latestUpdate: '2026-12-29T02:00:00.000Z',
      },
      '2026-12-29T02:00:00.000Z'
    )

    // clearAllFoods resets latestUpdate to '' but bumps monotonic updatedAt
    const clearUpdatedAt = nextMonotonicIso(
      olderNonEmpty.updatedAt,
      Date.parse('2026-12-29T02:00:00.000Z')
    )
    const clearedLocal = buildDailySyncDocument(
      {
        targetCaloriesIntake: 2000,
        foods: [],
        eatedList: [],
        recentFoods: [makeFood('f1', 'Rice')],
        latestUpdate: '',
      },
      clearUpdatedAt
    )

    const merged = mergeDailyDocuments(clearedLocal, olderNonEmpty)
    expect(merged.foods).toEqual([])
    expect(merged.eatedList).toEqual([])
    expect(merged.latestUpdate).toBe('')
    expect(merged.updatedAt).toBe(clearUpdatedAt)
    expect(areDailyDocsEqual(merged, clearedLocal)).toBe(true)
  })

  it('lets undoClearAllFoods with newer monotonic updatedAt beat the cleared doc despite older latestUpdate', () => {
    const cleared = buildDailySyncDocument(
      {
        targetCaloriesIntake: 2000,
        foods: [],
        eatedList: [],
        recentFoods: [],
        latestUpdate: '',
      },
      '2026-12-29T02:05:00.000Z'
    )

    const undoUpdatedAt = nextMonotonicIso(
      cleared.updatedAt,
      Date.parse('2026-12-29T02:05:00.000Z')
    )
    const restored = buildDailySyncDocument(
      {
        targetCaloriesIntake: 2000,
        foods: [makeFood('f1', 'Egg')],
        eatedList: ['f1'],
        recentFoods: [],
        latestUpdate: '2026-12-29T01:00:00.000Z',
      },
      undoUpdatedAt
    )

    const merged = mergeDailyDocuments(restored, cleared)
    expect(merged.foods).toHaveLength(1)
    expect(merged.latestUpdate).toBe('2026-12-29T01:00:00.000Z')
    expect(merged.updatedAt).toBe(undoUpdatedAt)
  })

  it('prefers remote on fresh-device merge and on exact timestamp tie', () => {
    const freshLocal = buildDailySyncDocument(
      {
        targetCaloriesIntake: 2000,
        foods: [],
        eatedList: [],
        recentFoods: [],
        latestUpdate: '',
      },
      EPOCH_ISO
    )
    const remote = buildDailySyncDocument(
      {
        targetCaloriesIntake: 2200,
        foods: [makeFood('f1', 'Oats')],
        eatedList: [],
        recentFoods: [],
        latestUpdate: '2026-12-28T10:00:00.000Z',
      },
      '2026-12-28T10:00:00.000Z'
    )

    expect(mergeDailyDocuments(freshLocal, remote)).toEqual(remote)

    const tieLocal = buildDailySyncDocument(
      {
        targetCaloriesIntake: 1900,
        foods: [],
        eatedList: [],
        recentFoods: [],
        latestUpdate: '',
      },
      remote.updatedAt
    )
    expect(mergeDailyDocuments(tieLocal, remote)).toEqual(remote)
  })
})

describe('daily normalization', () => {
  it('normalizes string numeric fields, invalid target calories, and prunes dangling eatedList IDs', () => {
    const raw = {
      targetCaloriesIntake: Number('NaN'),
      foods: [
        {
          id: 'f1',
          name: 'Chicken Breast',
          qty: '150' as unknown as number,
          unit: 'g',
          state: 'RAW' as const,
          carb: '0' as unknown as number,
          pro: '31.5' as unknown as number,
          fat: '3.6' as unknown as number,
          kcal: '165' as unknown as number,
          multiplier: '1.5' as unknown as number,
        },
      ],
      eatedList: ['f1', 'f1', 'dangling-id'],
      recentFoods: Array.from({ length: 20 }, (_, i) =>
        makeFood(`r${i}`, `Food ${i}`)
      ),
      latestUpdate: '2026-12-29T02:00:00.000Z',
    }

    const normalized = normalizeDailyData(raw)

    expect(normalized.targetCaloriesIntake).toBe(2000)
    expect(normalized.foods[0]).toEqual({
      id: 'f1',
      name: 'Chicken Breast',
      qty: 150,
      unit: 'g',
      state: 'RAW',
      carb: 0,
      pro: 31.5,
      fat: 3.6,
      kcal: 165,
      multiplier: 1.5,
    })
    expect(normalized.eatedList).toEqual(['f1'])
    expect(normalized.recentFoods).toHaveLength(15)
  })

  it('rejects malformed remote daily documents and strips unknown extra keys', () => {
    expect(normalizeRemoteDailyDoc(null)).toBeNull()
    expect(normalizeRemoteDailyDoc({ schemaVersion: 2 })).toBeNull()
    expect(
      normalizeRemoteDailyDoc({ schemaVersion: 1, updatedAt: 'invalid-date' })
    ).toBeNull()

    const doc = normalizeRemoteDailyDoc({
      schemaVersion: 1,
      updatedAt: '2026-12-29T09:00:00+07:00',
      targetCaloriesIntake: '2100',
      foods: [],
      eatedList: ['ghost'],
      recentFoods: [],
      latestUpdate: '',
      settings: { numberKeyboardPreview: false },
    })

    expect(doc).toEqual({
      schemaVersion: 1,
      updatedAt: '2026-12-29T02:00:00.000Z',
      targetCaloriesIntake: 2100,
      foods: [],
      eatedList: [],
      recentFoods: [],
      latestUpdate: '',
    })
    expect('settings' in (doc as unknown as Record<string, unknown>)).toBe(
      false
    )
  })
})

describe('foods overlay resolution & merge', () => {
  const bundledRice: FoodPreset = {
    name: 'Steamed Rice',
    qty: 100,
    unit: 'g',
    state: 'COOKED',
    carb: 28,
    pro: 2,
    fat: 0,
    kcal: 120,
    multiplier: 1,
    id: createFoodPresetId({
      name: 'Steamed Rice',
      qty: 100,
      unit: 'g',
      state: 'COOKED',
    }),
  }

  const bundledEgg: FoodPreset = {
    name: 'Boiled Egg',
    qty: 1,
    unit: 'egg',
    state: 'COOKED',
    carb: 1,
    pro: 6,
    fat: 5,
    kcal: 73,
    multiplier: 1,
    id: createFoodPresetId({
      name: 'Boiled Egg',
      qty: 1,
      unit: 'egg',
      state: 'COOKED',
    }),
  }

  const bundledPresets = [bundledRice, bundledEgg]
  const bundledIds = new Set(bundledPresets.map((p) => p.id))

  it('overlays edits, hides tombstoned bundled presets, and appends active custom foods', () => {
    const overlay: FoodsSyncDocument = {
      schemaVersion: FOODS_SCHEMA_VERSION,
      items: [
        // Override bundledRice kcal & carb
        {
          ...bundledRice,
          carb: 30,
          kcal: 130,
          updatedAt: '2026-12-29T02:00:00.000Z',
        },
        // Hide bundledEgg via tombstone
        {
          id: bundledEgg.id,
          updatedAt: '2026-12-29T02:00:00.000Z',
          deletedAt: '2026-12-29T02:00:00.000Z',
        },
        // Active custom food
        {
          id: 'custom-protein-shake',
          name: 'Whey Shake',
          qty: 1,
          unit: 'scoop',
          state: 'UNKNOWN',
          carb: 3,
          pro: 25,
          fat: 1,
          kcal: 121,
          multiplier: 1,
          updatedAt: '2026-12-29T02:01:00.000Z',
        },
        // Deleted custom food
        {
          id: 'deleted-custom',
          updatedAt: '2026-12-29T02:01:00.000Z',
          deletedAt: '2026-12-29T02:01:00.000Z',
        },
      ],
    }

    const catalog = resolveFoodCatalog(bundledPresets, overlay)

    expect(catalog).toHaveLength(2)
    expect(catalog[0]).toMatchObject({
      id: bundledRice.id,
      name: 'Steamed Rice',
      carb: 30,
      kcal: 130,
    })
    expect(catalog[1]).toMatchObject({
      id: 'custom-protein-shake',
      name: 'Whey Shake',
      pro: 25,
    })
    expect(catalog.find((f) => f.id === bundledEgg.id)).toBeUndefined()
  })

  it('merges item-level LWW and preserves bundled-preset tombstones while pruning expired custom tombstones', () => {
    const nowMs = Date.parse('2026-12-29T02:00:00.000Z')
    const expiredTs = '2026-10-01T00:00:00.000Z' // > 30 days old

    const local: FoodsSyncDocument = {
      schemaVersion: FOODS_SCHEMA_VERSION,
      items: [
        {
          id: bundledEgg.id,
          updatedAt: expiredTs,
          deletedAt: expiredTs,
        },
        {
          id: 'expired-custom',
          updatedAt: expiredTs,
          deletedAt: expiredTs,
        },
      ],
    }

    const remote: FoodsSyncDocument = {
      schemaVersion: FOODS_SCHEMA_VERSION,
      items: [
        {
          id: 'custom-1',
          name: 'Greek Yogurt',
          qty: 100,
          unit: 'g',
          state: 'UNKNOWN',
          carb: 4,
          pro: 10,
          fat: 0,
          kcal: 56,
          multiplier: 1,
          updatedAt: '2026-12-29T01:00:00.000Z',
        },
      ],
    }

    const merged = mergeFoodsDocuments(local, remote, bundledIds, nowMs)
    const ids = merged.items.map((i) => i.id)

    expect(ids).toContain(bundledEgg.id)
    expect(ids).toContain('custom-1')
    expect(ids).not.toContain('expired-custom')

    // Normalization and equality check
    const normalizedRemote = normalizeRemoteFoodsDoc(remote)
    expect(normalizedRemote).not.toBeNull()
    expect(areFoodsDocsEqual(remote, normalizedRemote!)).toBe(true)
  })
})
