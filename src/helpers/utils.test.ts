import { describe, expect, it } from 'vitest'

import {
  calculateKCAL,
  displayFoodQtyAndUnit,
  nutrientValue,
  parseQuickFoodInput,
} from '@/helpers/utils'
import type { FoodDB } from '@/hooks/useDB'

describe('calculateKCAL', () => {
  it('computes kcal from carb, protein, and fat', () => {
    expect(calculateKCAL({ carb: 60, pro: 25, fat: 20 })).toBe(520)
    expect(calculateKCAL({ carb: '10', pro: '5', fat: '2' })).toBe(78)
  })

  it('treats negative or invalid inputs as 0', () => {
    expect(calculateKCAL({ carb: -10, pro: 'abc', fat: '' })).toBe(0)
  })
})

describe('nutrientValue', () => {
  it('scales by multiplier and formats by default', () => {
    expect(nutrientValue(1200, 1.5)).toBe('1,800')
    expect(nutrientValue(120, 1.5, false)).toBe(180)
  })
})

describe('displayFoodQtyAndUnit', () => {
  const baseFood: FoodDB = {
    id: '1',
    name: 'Rice',
    qty: 100,
    unit: 'g',
    state: 'COOKED',
    carb: 28,
    pro: 2,
    fat: 0,
    kcal: 120,
    multiplier: 1,
  }

  it('omits space for Latin units and strips .00', () => {
    expect(displayFoodQtyAndUnit({ ...baseFood, multiplier: 1.5 })).toBe('150g')
    expect(displayFoodQtyAndUnit({ ...baseFood, qty: 1, multiplier: 1.25 })).toBe(
      '1.25g'
    )
  })

  it('adds space for non-Latin units', () => {
    expect(
      displayFoodQtyAndUnit({ ...baseFood, qty: 1, unit: 'จาน', multiplier: 2 })
    ).toBe('2 จาน')
    expect(
      displayFoodQtyAndUnit({ qty: 1, unit: 'จาน', multiplier: 1.5 })
    ).toBe('1.50 จาน')
  })
})

describe('parseQuickFoodInput', () => {
  it('parses name, qty+unit, and 3 macros with auto kcal', () => {
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60 25 20')).toEqual({
      name: 'ข้าวมันไก่',
      qty: 1,
      unit: 'จาน',
      carb: 60,
      pro: 25,
      fat: 20,
      kcal: 520,
      multiplier: 1,
    })
  })

  it('parses explicit 4-number format (kcal carb pro fat)', () => {
    expect(parseQuickFoodInput('Chicken Breast 150g 240 0 45 5')).toEqual({
      name: 'Chicken Breast',
      qty: 150,
      unit: 'g',
      kcal: 240,
      carb: 0,
      pro: 45,
      fat: 5,
      multiplier: 1,
    })
  })

  it('supports multi-word names and decimal qty/macros', () => {
    expect(parseQuickFoodInput('ข้าว มัน ไก่ 1.5จาน 60.5 25 19.5')).toEqual({
      name: 'ข้าว มัน ไก่',
      qty: 1.5,
      unit: 'จาน',
      carb: 60.5,
      pro: 25,
      fat: 19.5,
      kcal: 518,
      multiplier: 1,
    })
  })

  it('defaults qty and unit to 1 srv when omitted', () => {
    expect(parseQuickFoodInput('ข้าวมันไก่ 60 25 20')).toEqual({
      name: 'ข้าวมันไก่',
      qty: 1,
      unit: 'srv',
      carb: 60,
      pro: 25,
      fat: 20,
      kcal: 520,
      multiplier: 1,
    })
  })

  it('supports comma, semicolon, slash, and mixed nutrient separators', () => {
    const expected = {
      name: 'ข้าวมันไก่',
      qty: 1,
      unit: 'จาน',
      carb: 60,
      pro: 25,
      fat: 20,
      kcal: 520,
      multiplier: 1,
    }

    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60,25,20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60;25;20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60/25/20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60, 25 / 20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 520:60/25/20')).toEqual(
      expected
    )
    expect(parseQuickFoodInput('ข้าว/ไก่ 1จาน 60/25/20')).toEqual({
      ...expected,
      name: 'ข้าว/ไก่',
    })
  })

  it('returns null for invalid inputs', () => {
    expect(parseQuickFoodInput('')).toBeNull()
    expect(parseQuickFoodInput('ข้าวมันไก่ 60 25')).toBeNull()
    expect(parseQuickFoodInput('60 25 20')).toBeNull()
    expect(parseQuickFoodInput('100 60 25 20')).toBeNull()
    expect(parseQuickFoodInput('100/60/25/20')).toBeNull()
  })
})
