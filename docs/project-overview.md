# Project Overview

**Calories Intake** is a mobile-first single-page web application for logging daily food intake, calories, and macronutrients. All data is stored locally in browser `localStorage` via the `store` package.

## Tech Stack

- **Frontend**: React 17, TypeScript 5.5, Vite 2.7 (`@` alias -> `src/`)
- **UI**: `antd-mobile` v5, `antd-mobile-icons`, `@emotion/styled`, `@emotion/react`
- **Utilities**: `store`, `dayjs`, `numeral`, `uuid`, `clsx`, `escape-string-regexp`

## Scripts

- `yarn dev`: Start the Vite dev server on `http://localhost:3500`
- `yarn build`: Run `tsc && vite build`
- `yarn preview`: Preview the production build

## Architecture

- **Entry**: `src/main.tsx` -> `src/App.tsx` (`DBProvider`) -> `src/components/RootApp.tsx` (wrapped with `src/HOC/withSetup.tsx`).
- **Setup**: `withSetup` verifies that required `localStorage` keys exist via `dbIsExists()` and initializes missing keys via `createDB()`.
- **State Management**: `src/hooks/useDB.tsx` exposes `DBProvider` and `useDB()` as the single source of truth synchronized with `localStorage`.

### `localStorage` Keys

| Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `targetCaloriesIntake` | `number` | `2000` | Daily calorie goal |
| `foods` | `FoodDB[]` | `[]` | Logged foods for the current day |
| `eatedList` | `string[]` | `[]` | IDs of foods marked as eaten |
| `recentFoods` | `FoodDB[]` | `[]` | Recently logged foods (up to 15, deduplicated by name) |
| `settings` | `Settings` | `{ numberKeyboardPreview: true, displayLatestUpdate: true }` | UI preferences |
| `latestUpdate` | `string` | `''` | ISO timestamp of last food change |

## Feature Map

- **Summary (`src/components/SummaryCalories.tsx`)**: Displays Intake, Remaining, and Target kcal.
- **Actions (`src/components/ActionsRow.tsx`)**: Opens `FoodForm` to add food, or clears all logged foods with confirmation.
- **Food List (`src/components/FoodList.tsx`)**: Displays logged foods and macro totals (CARB, PRO, FAT). Clicking a food name opens edit mode; clicking numeric cells toggles eaten status. After resetting via `clearAllFoods()`, displays an in-memory **Undo** button in place of the latest update timestamp until a new food is added or the page is refreshed.
- **Food Form (`src/components/FoodForm.tsx`)**: Create, update, or delete food items with `NumberKeyboard` (`src/hooks/useNumberKeyboardWithForm.ts`), macro-to-kcal calculation and quick one-line fill (`parseQuickFoodInput` in `src/helpers/utils.ts`), and preset selection (`src/components/food-preset-popup/FoodPresetPopup.tsx`).
- **Preset Database (`src/constant/foodDatabase.ts`, `src/constant/foodPresetData.ts`)**: Built-in food/ingredient catalog and JSON export helper (`exportFoodsToJSON`).
- **Merge Foods (`src/components/MergeFoods.tsx`)**: Floating action bubble to select multiple logged foods and combine them into a single `COOKED` serving (`unit: 'srv'`).
- **Settings (`src/components/SettingsPopup.tsx`)**: Edit target calories, toggle UI settings, restore default settings, and export preset food data as JSON.
