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

const QTY_UNIT_REGEX = /^(\d+(?:\.\d{1,2})?)([^\d\s].*)$/
const NUMBER_PART = '(\\d+(?:\\.\\d{1,2})?)'
const SEP_PART = '(?:\\s*[,;/|:]\\s*|\\s+)'
const FOUR_NUMBERS_ONLY_REGEX = new RegExp(
  `^${NUMBER_PART}${SEP_PART}${NUMBER_PART}${SEP_PART}${NUMBER_PART}${SEP_PART}${NUMBER_PART}$`
)
const TRAILING_FOUR_NUTRIENTS_REGEX = new RegExp(
  `^(.+?)(?:\\s+|[,;/|:]\\s*)${NUMBER_PART}${SEP_PART}${NUMBER_PART}${SEP_PART}${NUMBER_PART}${SEP_PART}${NUMBER_PART}$`
)
const TRAILING_THREE_NUTRIENTS_REGEX = new RegExp(
  `^(.+?)(?:\\s+|[,;/|:]\\s*)${NUMBER_PART}${SEP_PART}${NUMBER_PART}${SEP_PART}${NUMBER_PART}$`
)

/**
 * Parse a compact one-line food string such as:
 * - "ข้าวมันไก่ 1จาน 60 25 20" (carb, pro, fat -> auto kcal)
 * - "ข้าวมันไก่ 1จาน 60/25/20" or "60,25,20" or "60;25;20"
 * - "ข้าวมันไก่ 1จาน 520 60 25 20" (explicit kcal, carb, pro, fat)
 * - "ข้าวมันไก่ 60 25 20" (defaults to 1 srv)
 */
export const parseQuickFoodInput = (input: string): ParsedQuickFood | null => {
  const trimmed = input.trim()
  if (!trimmed || FOUR_NUMBERS_ONLY_REGEX.test(trimmed)) {
    return null
  }

  let prefix: string
  let kcal: number
  let carb: number
  let pro: number
  let fat: number

  const fourMatch = trimmed.match(TRAILING_FOUR_NUTRIENTS_REGEX)
  if (fourMatch) {
    prefix = fourMatch[1].trim()
    kcal = Number(fourMatch[2])
    carb = Number(fourMatch[3])
    pro = Number(fourMatch[4])
    fat = Number(fourMatch[5])
  } else {
    const threeMatch = trimmed.match(TRAILING_THREE_NUTRIENTS_REGEX)
    if (!threeMatch) {
      return null
    }

    prefix = threeMatch[1].trim()
    carb = Number(threeMatch[2])
    pro = Number(threeMatch[3])
    fat = Number(threeMatch[4])
    kcal = Math.round(calculateKCAL({ carb, pro, fat }))
  }

  const prefixTokens = prefix.split(/\s+/).filter(Boolean)
  if (prefixTokens.length === 0) {
    return null
  }

  let qty = 1
  let unit = 'srv'
  let endIndex = prefixTokens.length - 1

  const qtyUnitMatch = prefixTokens[endIndex].match(QTY_UNIT_REGEX)
  if (qtyUnitMatch && endIndex > 0) {
    qty = Number(qtyUnitMatch[1])
    unit = qtyUnitMatch[2]
    endIndex -= 1
  }

  const name = prefixTokens.slice(0, endIndex + 1).join(' ').trim()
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
