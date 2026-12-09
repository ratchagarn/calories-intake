import { describe, expect, it } from 'vitest'

import {
  createFoodPresetId,
  f,
  foodPresetData,
  type FoodState,
} from '@/constant/foodPresetData'

describe('f() food shorthand parser', () => {
  it('parses qty, unit, state, kcal, and macros', () => {
    expect(f('ข้าวสวย', '100g', 'COOKED', '130:28|2|0')).toEqual({
      name: 'ข้าวสวย',
      qty: 100,
      unit: 'g',
      state: 'COOKED',
      kcal: 130,
      carb: 28,
      pro: 2,
      fat: 0,
    })
  })

  it('parses Thai units', () => {
    expect(f('ขนมปัง', '2แผ่น', 'UNKNOWN', '160:30|6|2')).toEqual({
      name: 'ขนมปัง',
      qty: 2,
      unit: 'แผ่น',
      state: 'UNKNOWN',
      kcal: 160,
      carb: 30,
      pro: 6,
      fat: 2,
    })
  })
})

describe('foodPresetData integrity', () => {
  const validStates: FoodState[] = ['RAW', 'COOKED', 'UNKNOWN']

  it('contains valid entries without NaN or negative numbers', () => {
    expect(foodPresetData.length).toBeGreaterThan(0)

    for (const item of foodPresetData) {
      expect(item.id.length).toBeGreaterThan(0)
      expect(item.name.trim().length).toBeGreaterThan(0)
      expect(validStates).toContain(item.state)
      expect(Number.isFinite(item.qty) && item.qty >= 0).toBe(true)
      expect(Number.isFinite(item.kcal) && item.kcal >= 0).toBe(true)
      expect(Number.isFinite(item.carb) && item.carb >= 0).toBe(true)
      expect(Number.isFinite(item.pro) && item.pro >= 0).toBe(true)
      expect(Number.isFinite(item.fat) && item.fat >= 0).toBe(true)
    }
  })

  it('generates deterministic unique IDs for all presets', () => {
    const first = foodPresetData[0]
    expect(createFoodPresetId(first)).toBe(first.id)

    const uniqueIds = new Set(foodPresetData.map((item) => item.id))
    expect(uniqueIds.size).toBe(foodPresetData.length)
  })
})
