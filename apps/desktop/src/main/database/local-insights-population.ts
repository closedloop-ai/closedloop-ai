import type { CategoryPopulation } from "@closedloop-ai/loops-api/insights";
import { nullableNumber } from "./db-helpers.js";

type WindowValue = number | bigint | string | null | undefined;

type WindowPopulationRow = {
  total: WindowValue;
  categories: WindowValue;
};

export function windowPopulationField(row: WindowPopulationRow): {
  population?: CategoryPopulation;
} {
  const total = nullableNumber(row.total);
  const categories = nullableNumber(row.categories);
  if (total === null || categories === null) {
    return {};
  }
  return { population: { total, categories } };
}
