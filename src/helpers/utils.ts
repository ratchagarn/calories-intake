import numeral from 'numeral'

import type { FoodPreset } from '@/constant/foodPresetData'

export const nutrientValue = (
  num: number,
  multiplier: number,
  useFormat = true
) => {
  const total = num * multiplier

  return useFormat ? numeral(total).format('0,0') : total
}

export const createRenderKey = () => new Date().getTime().toString()

export const displayFoodQtyAndUnit = (
  food: Pick<FoodPreset, 'qty' | 'unit' | 'multiplier'>
): string => {
  const { qty, unit, multiplier = 1 } = food

  const space = /[a-z]/i.test(unit) ? '' : ' '
  const totalQty = qty * multiplier

  return `${totalQty.toFixed(2).replace('.00', '')}${space}${unit}`
}

export interface MacroInput {
  carb: string | number
  pro: string | number
  fat: string | number
}

export const calculateKCAL = ({ carb, pro, fat }: MacroInput): number => {
  const sanitizeInput = (value: string | number): number => {
    const parsed = Number(value)
    return isNaN(parsed) || parsed < 0 ? 0 : parsed
  }

  const cleanCarb = sanitizeInput(carb)
  const cleanPro = sanitizeInput(pro)
  const cleanFat = sanitizeInput(fat)

  return cleanCarb * 4 + cleanPro * 4 + cleanFat * 9
}

export interface ParsedQuickFood {
  name: string
  qty: number
  unit: string
  carb: number
  pro: number
  fat: number
  kcal: number
  multiplier: number
}

const NUMBER_TOKEN_REGEX = /^\d+(\.\d{1,2})?$/
const QTY_UNIT_REGEX = /^(\d+(?:\.\d{1,2})?)([^\d\s].*)$/

/**
 * Parse a compact one-line food string such as:
 * - "ข้าวมันไก่ 1จาน 60 25 20" (carb, pro, fat -> auto kcal)
 * - "ข้าวมันไก่ 1จาน 520 60 25 20" (explicit kcal, carb, pro, fat)
 * - "ข้าวมันไก่ 60 25 20" (defaults to 1 srv)
 */
export const parseQuickFoodInput = (input: string): ParsedQuickFood | null => {
  const tokens = input.trim().split(/\s+/).filter(Boolean)

  if (tokens.length < 4) {
    return null
  }

  let endIndex = tokens.length - 1
  const trailingNumbers: number[] = []

  while (
    endIndex >= 0 &&
    trailingNumbers.length < 4 &&
    NUMBER_TOKEN_REGEX.test(tokens[endIndex])
  ) {
    trailingNumbers.unshift(Number(tokens[endIndex]))
    endIndex -= 1
  }

  if (trailingNumbers.length < 3 || endIndex < 0) {
    return null
  }

  let kcal: number
  let carb: number
  let pro: number
  let fat: number

  if (trailingNumbers.length === 4) {
    kcal = trailingNumbers[0]
    carb = trailingNumbers[1]
    pro = trailingNumbers[2]
    fat = trailingNumbers[3]
  } else {
    carb = trailingNumbers[0]
    pro = trailingNumbers[1]
    fat = trailingNumbers[2]
    kcal = Math.round(calculateKCAL({ carb, pro, fat }))
  }

  let qty = 1
  let unit = 'srv'

  const qtyUnitMatch = tokens[endIndex].match(QTY_UNIT_REGEX)
  if (qtyUnitMatch && endIndex > 0) {
    qty = Number(qtyUnitMatch[1])
    unit = qtyUnitMatch[2]
    endIndex -= 1
  }

  const name = tokens.slice(0, endIndex + 1).join(' ').trim()
  if (!name) {
    return null
  }

  return {
    name,
    qty,
    unit,
    carb,
    pro,
    fat,
    kcal,
    multiplier: 1,
  }
}
