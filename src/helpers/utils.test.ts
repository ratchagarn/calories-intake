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
  it('parses name, qty+unit, and 3 macros (no kcal, default multiplier 1)', () => {
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60 25 20')).toEqual({
      name: 'ข้าวมันไก่',
      qty: 1,
      unit: 'จาน',
      carb: 60,
      pro: 25,
      fat: 20,
      multiplier: 1,
    })
  })

  it('supports positional macros with optional xM multiplier', () => {
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60;25;20;x2')).toEqual({
      name: 'ข้าวมันไก่',
      qty: 1,
      unit: 'จาน',
      carb: 60,
      pro: 25,
      fat: 20,
      multiplier: 2,
    })
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60 25 20 x1.5')).toEqual({
      name: 'ข้าวมันไก่',
      qty: 1,
      unit: 'จาน',
      carb: 60,
      pro: 25,
      fat: 20,
      multiplier: 1.5,
    })
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60/25/20/X0.5')).toEqual({
      name: 'ข้าวมันไก่',
      qty: 1,
      unit: 'จาน',
      carb: 60,
      pro: 25,
      fat: 20,
      multiplier: 0.5,
    })
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน (60 25 20 x1.5)')).toEqual({
      name: 'ข้าวมันไก่',
      qty: 1,
      unit: 'จาน',
      carb: 60,
      pro: 25,
      fat: 20,
      multiplier: 1.5,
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
      multiplier: 1,
    })
  })

  it('supports food name ending with a number + 3 macros', () => {
    expect(parseQuickFoodInput('ไข่ต้ม 2 1 12 10')).toEqual({
      name: 'ไข่ต้ม 2',
      qty: 1,
      unit: 'srv',
      carb: 1,
      pro: 12,
      fat: 10,
      multiplier: 1,
    })
  })

  it('supports space-separated qty and known units without breaking non-unit names', () => {
    expect(parseQuickFoodInput('หมูกระเทียม 150 g 5 38 12')).toEqual({
      name: 'หมูกระเทียม',
      qty: 150,
      unit: 'g',
      carb: 5,
      pro: 38,
      fat: 12,
      multiplier: 1,
    })
    expect(parseQuickFoodInput('ไข่ต้ม 2 ฟอง 1 12 10')).toEqual({
      name: 'ไข่ต้ม',
      qty: 2,
      unit: 'ฟอง',
      carb: 1,
      pro: 12,
      fat: 10,
      multiplier: 1,
    })
    expect(parseQuickFoodInput('ไก่ทอด 5 ดาว 10 20 15')).toEqual({
      name: 'ไก่ทอด 5 ดาว',
      qty: 1,
      unit: 'srv',
      carb: 10,
      pro: 20,
      fat: 15,
      multiplier: 1,
    })
  })

  it('supports comma, semicolon, slash, pipe, dash, en-dash, and mixed nutrient separators', () => {
    const expected = {
      name: 'ข้าวมันไก่',
      qty: 1,
      unit: 'จาน',
      carb: 60,
      pro: 25,
      fat: 20,
      multiplier: 1,
    }

    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60,25,20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60;25;20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60/25/20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60, 25 / 20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน - 60 25 20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน – 60/25/20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน | 60 25 20')).toEqual(expected)
    expect(parseQuickFoodInput('ข้าว/ไก่ 1จาน 60/25/20')).toEqual({
      ...expected,
      name: 'ข้าว/ไก่',
    })
  })

  it('supports unit-suffixed positional macros', () => {
    expect(parseQuickFoodInput('หมูกระเทียม 150g 5g 38g 12g')).toEqual({
      name: 'หมูกระเทียม',
      qty: 150,
      unit: 'g',
      carb: 5,
      pro: 38,
      fat: 12,
      multiplier: 1,
    })
  })

  it('supports labeled macros in standard and mixed order with optional multiplier and parens', () => {
    expect(parseQuickFoodInput('หมูกระเทียม 150g C5 P38 F12')).toEqual({
      name: 'หมูกระเทียม',
      qty: 150,
      unit: 'g',
      carb: 5,
      pro: 38,
      fat: 12,
      multiplier: 1,
    })
    expect(parseQuickFoodInput('หมูกระเทียม 150g -C5 P38 F12')).toEqual({
      name: 'หมูกระเทียม',
      qty: 150,
      unit: 'g',
      carb: 5,
      pro: 38,
      fat: 12,
      multiplier: 1,
    })
    expect(parseQuickFoodInput('หมูกระเทียม 150g C5 P38 F12 x1.5')).toEqual({
      name: 'หมูกระเทียม',
      qty: 150,
      unit: 'g',
      carb: 5,
      pro: 38,
      fat: 12,
      multiplier: 1.5,
    })
    expect(parseQuickFoodInput('อกไก่ 150 g P38 C0 F4 M2')).toEqual({
      name: 'อกไก่',
      qty: 150,
      unit: 'g',
      carb: 0,
      pro: 38,
      fat: 4,
      multiplier: 2,
    })
    expect(parseQuickFoodInput('หมูกระเทียม 150g (C:5g P:38g F:12g x2)')).toEqual(
      {
        name: 'หมูกระเทียม',
        qty: 150,
        unit: 'g',
        carb: 5,
        pro: 38,
        fat: 12,
        multiplier: 2,
      }
    )
    expect(
      parseQuickFoodInput('Chicken 150g carb=0g, protein=45g, fat=5g')
    ).toEqual({
      name: 'Chicken',
      qty: 150,
      unit: 'g',
      carb: 0,
      pro: 45,
      fat: 5,
      multiplier: 1,
    })
  })

  it('returns null for invalid inputs', () => {
    expect(parseQuickFoodInput('')).toBeNull()
    expect(parseQuickFoodInput('ข้าวมันไก่ 60 25')).toBeNull()
    expect(parseQuickFoodInput('ข้าวมันไก่ 150g 60 25')).toBeNull()
    expect(parseQuickFoodInput('60 25 20')).toBeNull()
    expect(parseQuickFoodInput('100 60 25 20')).toBeNull()
    expect(parseQuickFoodInput('100/60/25/20')).toBeNull()
    expect(parseQuickFoodInput('123 60 25 20')).toBeNull()
    expect(parseQuickFoodInput('C60 P25 F20')).toBeNull()
    expect(parseQuickFoodInput('ข้าว C60 P25')).toBeNull()
    expect(parseQuickFoodInput('หมูกระเทียม 150g (C5 P38)')).toBeNull()
    expect(
      parseQuickFoodInput('หมูกระเทียม 150g (280kcal C:5g P:38g F:12g)')
    ).toBeNull()
    expect(parseQuickFoodInput('ข้าว C10 C20 P5 F5')).toBeNull()
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60;25;20;x0')).toBeNull()
    expect(parseQuickFoodInput('ข้าวมันไก่ 1จาน 60 25 20 x0.00')).toBeNull()
    expect(parseQuickFoodInput('หมูกระเทียม 150g C5 P38 F12 x0')).toBeNull()
    expect(parseQuickFoodInput('หมูกระเทียม 150g C5 P38 F12 M0')).toBeNull()
  })
})
