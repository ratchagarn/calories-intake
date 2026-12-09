import { describe, expect, it } from 'vitest'

import { addToRecentFoods, mergeFoods } from '@/helpers/foodList'
import type { FoodDB } from '@/hooks/useDB'

const makeFood = (overrides: Partial<FoodDB> = {}): FoodDB => ({
  id: 'id-1',
  name: 'Food A',
  qty: 100,
  unit: 'g',
  state: 'COOKED',
  carb: 10,
  pro: 20,
  fat: 5,
  kcal: 165,
  multiplier: 1,
  ...overrides,
})

describe('mergeFoods', () => {
  it('sums scaled macros and rounds after summing', () => {
    const foods: FoodDB[] = [
      makeFood({
        id: '1',
        carb: 10,
        pro: 10,
        fat: 3,
        kcal: 107,
        multiplier: 0.5,
      }),
      makeFood({
        id: '2',
        carb: 10,
        pro: 10,
        fat: 3,
        kcal: 107,
        multiplier: 0.5,
      }),
    ]

    const merged = mergeFoods(foods, 'Lunch Set')

    expect(merged.name).toBe('Lunch Set')
    expect(merged.qty).toBe(1)
    expect(merged.unit).toBe('srv')
    expect(merged.multiplier).toBe(1)
    expect(merged.state).toBe('COOKED')
    expect(merged.id).toBeTruthy()
    expect(merged.carb).toBe(10)
    expect(merged.pro).toBe(10)
    expect(merged.fat).toBe(3)
    expect(merged.kcal).toBe(107)
  })
})

describe('addToRecentFoods', () => {
  it('prepends newest item and deduplicates by case-insensitive trimmed name', () => {
    const existing = [
      makeFood({ id: '1', name: 'Rice', kcal: 120 }),
      makeFood({ id: '2', name: 'Egg', kcal: 70 }),
    ]
    const updatedRice = makeFood({ id: '3', name: '  rice ', kcal: 150 })

    const result = addToRecentFoods(existing, updatedRice)

    expect(result.map((item) => item.id)).toEqual(['3', '2'])
    expect(result[0].kcal).toBe(150)
  })

  it('caps the list at max items', () => {
    const existing = Array.from({ length: 15 }, (_, index) =>
      makeFood({ id: `id-${index}`, name: `Food ${index}` })
    )
    const newest = makeFood({ id: 'id-new', name: 'Newest Food' })

    const result = addToRecentFoods(existing, newest, 15)

    expect(result).toHaveLength(15)
    expect(result[0].id).toBe('id-new')
    expect(result[14].id).toBe('id-13')
  })
})
