---
name: calories-intake-overview
description: >-
  Project overview, architecture, data models, localStorage schema, and feature
  map for the Calories Intake web app. Use when onboarding to the codebase,
  adding features, modifying food tracking or preset data, or debugging state
  and localStorage behavior.
---

# Calories Intake Project Overview

**Calories Intake** is a mobile-first single-page web application for daily food, calorie, and macronutrient tracking. All user data is persisted client-side in `localStorage` via the `store` library (no backend).

## Tech Stack & Tooling

- **Framework**: React 17 + TypeScript 5.5 + Vite 2.7
- **Path Alias**: `@` maps to `src/` (configured in `vite.config.ts`)
- **UI & Styling**: `antd-mobile` v5, `antd-mobile-icons`, `@emotion/styled`, `@emotion/react`
- **Utilities**: `store` (localStorage wrapper), `dayjs`, `numeral`, `uuid`, `clsx`, `escape-string-regexp`
- **Dev Server**: `yarn dev` (runs on `http://localhost:3500`)
- **Build & Type Check**: `yarn build` (`tsc && vite build`)
- **Tests**: `yarn test` (`vitest run`) and `yarn test:watch` (see `docs/testing.md`)

## Application Bootstrap

1. `src/main.tsx` mounts `App`.
2. `src/App.tsx` wraps `RootApp` with `DBProvider` (`src/hooks/useDB.tsx`).
3. `src/components/RootApp.tsx` is wrapped with `withSetup` (`src/HOC/withSetup.tsx`), which checks `dbIsExists()` and calls `createDB()` to seed default `localStorage` keys on first load.

## State & `localStorage` Schema (`src/hooks/useDB.tsx`)

All persistence is managed through `DBProvider` and accessed via `useDB()`.

| `localStorage` Key | Type | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `targetCaloriesIntake` | `number` | `2000` | Daily calorie target (kcal) |
| `foods` | `FoodDB[]` | `[]` | Logged food entries for the day |
| `eatedList` | `string[]` | `[]` | IDs of logged foods marked as eaten |
| `recentFoods` | `FoodDB[]` | `[]` | Recently logged foods (up to 15, deduplicated by name, preserved on clear) |
| `settings` | `Settings` | `{ numberKeyboardPreview: true, displayLatestUpdate: true }` | UI preferences |
| `latestUpdate` | `string` | `''` | ISO timestamp of the last food mutation |

### Core Data Models

- `FoodState`: `'RAW' | 'COOKED' | 'UNKNOWN'` (`src/constant/foodPresetData.ts`)
- `Food`: `{ name, qty, state, unit, carb, pro, fat, kcal }`
- `FoodPreset` (extends `Food`): adds `{ id: string, multiplier: number }`
- `FoodDB` (extends `FoodPreset`): adds `{ updatedAt?: string }` (`src/hooks/useDB.tsx`)
- `Settings`: `{ numberKeyboardPreview: boolean, displayLatestUpdate: boolean }`

## Directory & Component Map

- `src/components/Layout.tsx`: Top `NavBar` and settings trigger (`SettingsPopup`).
- `src/components/SummaryCalories.tsx`: 3-column summary card (Intake, Remain, Target kcal).
- `src/components/ActionsRow.tsx`: "Add Food" button (opens `FoodForm`) and reset/clear-all button (`clearAllFoods`).
- `src/components/FoodList.tsx`: Daily food table with macro totals (CARB, PRO, FAT). Tapping a food name opens `FoodForm` in edit mode; tapping numeric columns toggles `eatedList` (strikethrough). After `clearAllFoods()`, shows an in-memory `Undo` button in place of `Latest update` until a new food is added or the browser refreshes.
- `src/components/FoodForm.tsx`: Popup form for creating, editing, or deleting a food entry. Integrates `NumberKeyboard` via `src/hooks/useNumberKeyboardWithForm.ts`, macro-to-kcal calculation (`calculateKCAL` in `src/helpers/utils.ts`), and `FoodPresetPopup`.
- `src/components/food-preset-popup/`: Searchable preset picker (`FoodPresetPopup.tsx`, `FoodItemGroup.tsx`, `FoodItem.tsx`) with debounced search (`src/helpers/debounce.ts`).
- `src/components/MergeFoods.tsx`: Floating bubble workflow (`useMergeFoods`) to select multiple logged items and merge them into a single `COOKED` entry (`unit: 'srv'`, `qty: 1`, `multiplier: 1`) using `Math.ceil` per item's scaled nutrients.
- `src/components/SettingsPopup.tsx`: Target kcal editor, settings toggles, restore defaults, and JSON export (`exportFoodsToJSON`).
- `src/constant/foodDatabase.ts` & `src/constant/foodPresetData.ts`: Built-in food/ingredient preset catalog and compact `f(name, qty, state, nutrients)` helper (`"kcal:carb|pro|fat"`).
- `src/helpers/utils.ts`: `nutrientValue`, `displayFoodQtyAndUnit`, `calculateKCAL` (`carb * 4 + pro * 4 + fat * 9`), `parseQuickFoodInput` (one-line food shorthand parser), `createRenderKey`.

## Key Conventions & Notes

- Ignore any files ending in `.bak`.
- `FoodList` computes macro totals using `Math.ceil(value * multiplier)` per row, while `getTotalCaloriesIntake()` in `useDB` sums `food.kcal * food.multiplier`.
- Deleting a food via `deleteFood(id, newFood?)` also removes its ID from `eatedList`, and optionally appends `newFood` (used by `MergeFoods` to atomically replace merged items).
- Always run TypeScript type check (`yarn build` or `npx tsc --noEmit`) and ESLint after modifying source files.
