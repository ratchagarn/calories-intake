import { v4 as uuidv4 } from 'uuid'

import type { FoodDB } from '@/hooks/useDB'

export const DEFAULT_MAX_RECENT_FOODS = 15

export const mergeFoods = (selectedFoods: FoodDB[], name: string): FoodDB => {
  const rawTotals = selectedFoods.reduce(
    (acc, current) => {
      const m = current.multiplier ?? 1

      return {
        carb: acc.carb + current.carb * m,
        pro: acc.pro + current.pro * m,
        fat: acc.fat + current.fat * m,
        kcal: acc.kcal + current.kcal * m,
      }
    },
    { carb: 0, pro: 0, fat: 0, kcal: 0 }
  )

  return {
    id: uuidv4(),
    name,
    unit: 'srv',
    qty: 1,
    multiplier: 1,
    state: 'COOKED',
    carb: Math.round(rawTotals.carb),
    pro: Math.round(rawTotals.pro),
    fat: Math.round(rawTotals.fat),
    kcal: Math.round(rawTotals.kcal),
  }
}

export const addToRecentFoods = (
  recentFoods: FoodDB[],
  food: FoodDB,
  max: number = DEFAULT_MAX_RECENT_FOODS
): FoodDB[] => {
  const normalizedName = food.name.trim().toLowerCase()

  return [
    food,
    ...recentFoods.filter(
      (item) => item.name.trim().toLowerCase() !== normalizedName
    ),
  ].slice(0, max)
}
