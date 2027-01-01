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
  multiplier: number
}

interface ExtractedNutrients {
  prefix: string
  carb: number
  pro: number
  fat: number
  multiplier: number
}

type LabeledBlockResult =
  | {
      status: 'ok'
      carb: number
      pro: number
      fat: number
      multiplier: number
    }
  | { status: 'invalid' }
  | { status: 'none' }

type LabeledExtractResult =
  | { status: 'ok'; data: ExtractedNutrients }
  | { status: 'invalid' }
  | { status: 'none' }

interface ExtractedQtyUnit {
  name: string
  qty: number
  unit: string
}

const QTY_UNIT_REGEX = /^(\d+(?:\.\d{1,2})?)([^\d\s].*)$/
const NUMBER_PATTERN = '\\d+(?:\\.\\d{1,2})?'
const NUMBER_ONLY_REGEX = new RegExp(`^${NUMBER_PATTERN}$`)
const PURELY_NUMERIC_NAME_REGEX = /^\d+(?:\.\d+)?(?:\s+\d+(?:\.\d+)?)*$/
const TRAILING_PARENS_REGEX = /^(.*?)\s*\(([^()]+)\)$/
const TRAILING_PREFIX_SEPS_REGEX = /[\s\-–—|:;,]+$/
const SEP_PATTERN = '(?:\\s*[,;/|:]\\s*|\\s+)'

const KNOWN_SPACE_UNITS = new Set<string>([
  'g',
  'kg',
  'mg',
  'ml',
  'l',
  'oz',
  'lb',
  'tbsp',
  'tsp',
  'cup',
  'cups',
  'srv',
  'serving',
  'servings',
  'pc',
  'pcs',
  'slice',
  'slices',
  'scoop',
  'scoops',
  'bottle',
  'can',
  'pack',
  'box',
  'bowl',
  'plate',
  'จาน',
  'ชาม',
  'ถ้วย',
  'แก้ว',
  'ขวด',
  'กระป๋อง',
  'ซอง',
  'กล่อง',
  'ชิ้น',
  'ฟอง',
  'แผ่น',
  'ลูก',
  'ผล',
  'ใบ',
  'ไม้',
  'คำ',
  'ทัพพี',
  'ช้อน',
  'ช้อนโต๊ะ',
  'ช้อนชา',
  'กรัม',
  'กิโล',
  'มล',
  'ลิตร',
  'มื้อ',
  'ชุด',
  'เซต',
])

const LABELED_MACRO_ITEM_PATTERN = `(?:carbs|carb|c|protein|pro|p|fat|f)(?:\\s*[:=]\\s*|\\s*)${NUMBER_PATTERN}g?`
const LABELED_MULT_ITEM_PATTERN = `(?:multiplier|mult|m|x)(?:\\s*[:=]\\s*|\\s*)${NUMBER_PATTERN}`
const LABELED_ITEM_PATTERN = `(?:${LABELED_MACRO_ITEM_PATTERN}|${LABELED_MULT_ITEM_PATTERN})`

const LABELED_ITEM_START_REGEX = new RegExp(
  `^(carbs|carb|c|protein|pro|p|fat|f|multiplier|mult|m|x)(?:\\s*[:=]\\s*|\\s*)(${NUMBER_PATTERN})(g?)(?=$|\\s|[,;/|:])`,
  'i'
)
const LEADING_SEP_REGEX = new RegExp(`^${SEP_PATTERN}`)

const TRAILING_LABELED_REGEX = new RegExp(
  `^(.*?)(?:^|\\s+|[-,;/|:–—]\\s*)(${LABELED_ITEM_PATTERN}(?:${SEP_PATTERN}${LABELED_ITEM_PATTERN})+)$`,
  'i'
)

const POSITIONAL_TAIL_PATTERN = `(${NUMBER_PATTERN})(g?)${SEP_PATTERN}(${NUMBER_PATTERN})(g?)${SEP_PATTERN}(${NUMBER_PATTERN})(g?)(?:${SEP_PATTERN}x(${NUMBER_PATTERN}))?`

const POSITIONAL_TAIL_REGEX = new RegExp(`^${POSITIONAL_TAIL_PATTERN}$`, 'i')
const TRAILING_POSITIONAL_REGEX = new RegExp(
  `^(.+?)(?:\\s+|[,;/|:–—]\\s*)${POSITIONAL_TAIL_PATTERN}$`,
  'i'
)

const parseLabeledNutrientBlock = (block: string): LabeledBlockResult => {
  let rest = block.trim()
  if (!rest) {
    return { status: 'none' }
  }

  let carb: number | undefined
  let pro: number | undefined
  let fat: number | undefined
  let multiplier: number | undefined
  let sawLabel = false

  while (rest.length > 0) {
    const match = rest.match(LABELED_ITEM_START_REGEX)
    if (!match) {
      return sawLabel ? { status: 'invalid' } : { status: 'none' }
    }

    sawLabel = true
    const label = match[1].toLowerCase()
    const value = Number(match[2])
    const hasGramSuffix = Boolean(match[3])

    if (label === 'c' || label === 'carb' || label === 'carbs') {
      if (carb !== undefined) {
        return { status: 'invalid' }
      }
      carb = value
    } else if (label === 'p' || label === 'pro' || label === 'protein') {
      if (pro !== undefined) {
        return { status: 'invalid' }
      }
      pro = value
    } else if (label === 'f' || label === 'fat') {
      if (fat !== undefined) {
        return { status: 'invalid' }
      }
      fat = value
    } else {
      if (hasGramSuffix || multiplier !== undefined || value <= 0) {
        return { status: 'invalid' }
      }
      multiplier = value
    }

    rest = rest.slice(match[0].length)
    if (rest.length > 0) {
      const sepMatch = rest.match(LEADING_SEP_REGEX)
      if (!sepMatch) {
        return { status: 'invalid' }
      }
      rest = rest.slice(sepMatch[0].length).trim()
    }
  }

  if (carb === undefined || pro === undefined || fat === undefined) {
    return { status: 'invalid' }
  }

  return {
    status: 'ok',
    carb,
    pro,
    fat,
    multiplier: multiplier ?? 1,
  }
}

const extractLabeledNutrients = (input: string): LabeledExtractResult => {
  const parenMatch = input.match(TRAILING_PARENS_REGEX)
  if (parenMatch) {
    const parsed = parseLabeledNutrientBlock(parenMatch[2])
    if (parsed.status === 'ok') {
      return {
        status: 'ok',
        data: {
          prefix: parenMatch[1],
          carb: parsed.carb,
          pro: parsed.pro,
          fat: parsed.fat,
          multiplier: parsed.multiplier,
        },
      }
    }
    if (parsed.status === 'invalid') {
      return { status: 'invalid' }
    }
    return { status: 'none' }
  }

  const tailMatch = input.match(TRAILING_LABELED_REGEX)
  if (!tailMatch) {
    return { status: 'none' }
  }

  const parsed = parseLabeledNutrientBlock(tailMatch[2])
  if (parsed.status === 'ok') {
    return {
      status: 'ok',
      data: {
        prefix: tailMatch[1],
        carb: parsed.carb,
        pro: parsed.pro,
        fat: parsed.fat,
        multiplier: parsed.multiplier,
      },
    }
  }

  return parsed.status === 'invalid'
    ? { status: 'invalid' }
    : { status: 'none' }
}

const extractPositionalNutrients = (
  input: string
): ExtractedNutrients | null => {
  const parenMatch = input.match(TRAILING_PARENS_REGEX)
  if (parenMatch) {
    const insideMatch = parenMatch[2].trim().match(POSITIONAL_TAIL_REGEX)
    if (!insideMatch) {
      return null
    }

    const multiplier = insideMatch[7] !== undefined ? Number(insideMatch[7]) : 1
    if (multiplier <= 0) {
      return null
    }

    return {
      prefix: parenMatch[1],
      carb: Number(insideMatch[1]),
      pro: Number(insideMatch[3]),
      fat: Number(insideMatch[5]),
      multiplier,
    }
  }

  const match = input.match(TRAILING_POSITIONAL_REGEX)
  if (!match) {
    return null
  }

  const carbHasG = Boolean(match[3])
  const proHasG = Boolean(match[5])
  const fatHasG = Boolean(match[7])

  // Avoid consuming a g-suffixed qty as carb when only 2 macros follow (e.g., "ข้าวมันไก่ 150g 60 25")
  if (carbHasG && !proHasG && !fatHasG) {
    return null
  }

  const multiplier = match[8] !== undefined ? Number(match[8]) : 1
  if (multiplier <= 0) {
    return null
  }

  return {
    prefix: match[1],
    carb: Number(match[2]),
    pro: Number(match[4]),
    fat: Number(match[6]),
    multiplier,
  }
}

const cleanPrefix = (rawPrefix: string): string =>
  rawPrefix.trim().replace(TRAILING_PREFIX_SEPS_REGEX, '').trim()

const extractQtyAndUnit = (prefix: string): ExtractedQtyUnit | null => {
  const tokens = prefix.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) {
    return null
  }

  let qty = 1
  let unit = 'srv'
  let endIndex = tokens.length - 1

  const qtyUnitMatch = tokens[endIndex].match(QTY_UNIT_REGEX)
  if (qtyUnitMatch && endIndex > 0) {
    qty = Number(qtyUnitMatch[1])
    unit = qtyUnitMatch[2]
    endIndex -= 1
  } else if (
    endIndex >= 2 &&
    NUMBER_ONLY_REGEX.test(tokens[endIndex - 1]) &&
    KNOWN_SPACE_UNITS.has(tokens[endIndex].toLowerCase())
  ) {
    qty = Number(tokens[endIndex - 1])
    unit = tokens[endIndex]
    endIndex -= 2
  }

  const name = tokens.slice(0, endIndex + 1).join(' ').trim()
  if (!name || PURELY_NUMERIC_NAME_REGEX.test(name)) {
    return null
  }

  return { name, qty, unit }
}

/**
 * Parse a compact one-line food string such as:
 * - "ข้าวมันไก่ 1จาน 60 25 20" (positional carb, pro, fat)
 * - "ข้าวมันไก่ 1จาน 60;25;20;x2" (optional multiplier > 0)
 * - "หมูกระเทียม 150g C5 P38 F12 x1.5" (labeled macros in any order)
 * - "หมูกระเทียม 150 g (C:5g P:38g F:12g)" (optional parens and g suffix)
 */
export const parseQuickFoodInput = (input: string): ParsedQuickFood | null => {
  const trimmed = input.trim()
  if (!trimmed) {
    return null
  }

  // Stage 1A: Labeled nutrient tail (highest priority)
  const labeledResult = extractLabeledNutrients(trimmed)
  if (labeledResult.status === 'invalid') {
    return null
  }

  // Stage 1B: Positional nutrient tail (fallback)
  const nutrients =
    labeledResult.status === 'ok'
      ? labeledResult.data
      : extractPositionalNutrients(trimmed)

  if (!nutrients) {
    return null
  }

  // Stage 2: Prefix cleanup
  const prefix = cleanPrefix(nutrients.prefix)

  // Stage 3: Qty & unit extraction + name validation
  const qtyUnit = extractQtyAndUnit(prefix)
  if (!qtyUnit) {
    return null
  }

  return {
    name: qtyUnit.name,
    qty: qtyUnit.qty,
    unit: qtyUnit.unit,
    carb: nutrients.carb,
    pro: nutrients.pro,
    fat: nutrients.fat,
    multiplier: nutrients.multiplier,
  }
}
