# Testing

Unit tests use **Vitest** (`vitest.config.ts`) running in the `node` environment.

## Commands

- `yarn test`: Run all unit tests once (`vitest run`).
- `yarn test:watch`: Run Vitest in watch mode.

## Test Suites

- `src/helpers/utils.test.ts`: Tests `parseQuickFoodInput`, `calculateKCAL`, `displayFoodQtyAndUnit`, and `nutrientValue`.
- `src/constant/foodPresetData.test.ts`: Tests the `f()` shorthand parser and validates every entry in `foodDatabase` for non-empty names, valid states, and non-negative finite numbers.
- `src/helpers/foodList.test.ts`: Tests `mergeFoods` (sum-then-round nutrient totals) and `addToRecentFoods` (deduplication by trimmed lowercase name and max-item cap).
