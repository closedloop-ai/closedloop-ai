import type { KpiFormat } from "../../types/insights.ts";
import { aggregations, ratio, round } from "./aggregations.ts";
import { branchMeasures, prMeasures, sessionMeasures } from "./measures.ts";
import type {
  NormalizedDeliveryRows,
  NormalizedPr,
} from "./normalized-rows.ts";
import {
  branchPopulations,
  type PrPopulation,
  type PrPopulationKey,
  prPopulations,
  sessionPopulations,
} from "./populations.ts";
import type { DeliveryKpiDefinition, DeliveryKpiKey } from "./registry.ts";
import { DELIVERY_KPI_REGISTRY } from "./registry.ts";

export type DeliveryKpi = {
  key: DeliveryKpiKey;
  value: number | null;
  label: string;
  help: string;
  format: KpiFormat;
};

export type DeliveryKpis = Partial<Record<DeliveryKpiKey, DeliveryKpi>>;

export type DeliveryKpiValues = Map<DeliveryKpiKey, number | null>;

export type DeliveryKpiResult = {
  kpis: DeliveryKpis;
  values: DeliveryKpiValues;
};

function applyEnrichedFilter(
  prs: NormalizedPr[],
  onlyEnriched: boolean | undefined
): NormalizedPr[] {
  if (onlyEnriched) {
    return prs.filter((pr) => pr.enriched);
  }
  return prs;
}

type PopulationCache = Map<string, readonly unknown[]>;

function memoizePopulation<T>(
  cache: PopulationCache,
  cacheKey: string,
  select: () => T[]
): T[] {
  const cached = cache.get(cacheKey);
  if (cached !== undefined) {
    return cached as T[];
  }
  const selected = select();
  cache.set(cacheKey, selected);
  return selected;
}

function resolvePrPopulation(
  key: PrPopulationKey,
  rows: NormalizedDeliveryRows,
  cache: PopulationCache
): NormalizedPr[] {
  return memoizePopulation(cache, `pr:${key}`, () => {
    const select: PrPopulation = prPopulations[key];
    return select(rows, (armKey) => resolvePrPopulation(armKey, rows, cache));
  });
}

function measureBase(
  def: Extract<DeliveryKpiDefinition, { source: "pr" | "branch" | "session" }>,
  rows: NormalizedDeliveryRows,
  cache: PopulationCache
): number | null {
  const values = collectValues(def, rows, cache);
  return aggregations[def.aggregate](values);
}

function collectValues(
  def: Extract<DeliveryKpiDefinition, { source: "pr" | "branch" | "session" }>,
  rows: NormalizedDeliveryRows,
  cache: PopulationCache
): number[] {
  const raw = collectRawValues(def, rows, cache);
  return raw.filter((value): value is number => value !== null);
}

function collectRawValues(
  def: Extract<DeliveryKpiDefinition, { source: "pr" | "branch" | "session" }>,
  rows: NormalizedDeliveryRows,
  cache: PopulationCache
): (number | null)[] {
  if (def.source === "pr") {
    const population = applyEnrichedFilter(
      resolvePrPopulation(def.population, rows, cache),
      def.onlyEnriched
    );
    return population.map((pr) => prMeasures[def.measure](pr));
  }
  if (def.source === "branch") {
    const population = memoizePopulation(
      cache,
      `branch:${def.population}`,
      () => branchPopulations[def.population](rows)
    );
    return population.map((branch) => branchMeasures[def.measure](branch));
  }
  if (def.source === "session") {
    const population = memoizePopulation(
      cache,
      `session:${def.population}`,
      () => sessionPopulations[def.population](rows)
    );
    return population.map((session) => sessionMeasures[def.measure](session));
  }
  const exhaustive: never = def;
  throw new Error(
    `Unhandled base KPI source: ${String((exhaustive as { source: string }).source)}`
  );
}

function roundBaseForDisplay(
  raw: number | null,
  def: Extract<DeliveryKpiDefinition, { source: "pr" | "branch" | "session" }>
): number | null {
  if (raw === null || def.round === undefined) {
    return raw;
  }
  return round(raw, def.round);
}

function validateDerivedReferencesBase(
  registry: readonly DeliveryKpiDefinition[]
): void {
  const sourceByKey = new Map<DeliveryKpiKey, DeliveryKpiDefinition["source"]>(
    registry.map((def) => [def.key, def.source])
  );
  for (const def of registry) {
    if (def.source !== "derived") {
      continue;
    }
    for (const refKey of [
      def.derived.numeratorKpi,
      def.derived.denominatorKpi,
    ]) {
      if (sourceByKey.get(refKey) === "derived") {
        throw new Error(
          `Derived KPI "${def.key}" references derived KPI "${refKey}"; derived KPIs may reference only base KPIs, not other derived KPIs.`
        );
      }
    }
  }
}

function computeDerived(
  def: Extract<DeliveryKpiDefinition, { source: "derived" }>,
  rawValues: Map<DeliveryKpiKey, number | null>
): number | null {
  const numerator = rawValues.get(def.derived.numeratorKpi) ?? null;
  const denominator = rawValues.get(def.derived.denominatorKpi) ?? null;
  if (numerator === null || denominator === null) {
    return null;
  }
  const result = ratio(numerator, denominator, def.derived.scale ?? 1);
  return def.round === undefined || result === null
    ? result
    : round(result, def.round);
}

function toKpi(def: DeliveryKpiDefinition, value: number | null): DeliveryKpi {
  return {
    key: def.key,
    value,
    label: def.label,
    help: def.help,
    format: def.format,
  };
}

validateDerivedReferencesBase(DELIVERY_KPI_REGISTRY);

function computeDeliveryKpiResult(
  rows: NormalizedDeliveryRows
): DeliveryKpiResult {
  const values: DeliveryKpiValues = new Map();
  const rawValues: Map<DeliveryKpiKey, number | null> = new Map();
  const kpis: DeliveryKpis = {};

  const populationCache: PopulationCache = new Map();

  for (const def of DELIVERY_KPI_REGISTRY) {
    if (def.source === "derived") {
      continue;
    }
    const raw = measureBase(def, rows, populationCache);
    rawValues.set(def.key, raw);
    const displayed = roundBaseForDisplay(raw, def);
    values.set(def.key, displayed);
    if (!def.internal) {
      kpis[def.key] = toKpi(def, displayed);
    }
  }

  for (const def of DELIVERY_KPI_REGISTRY) {
    if (def.source !== "derived") {
      continue;
    }
    const finalized = computeDerived(def, rawValues);
    values.set(def.key, finalized);
    if (!def.internal) {
      kpis[def.key] = toKpi(def, finalized);
    }
  }

  return { kpis, values };
}

function computeDeliveryKpis(rows: NormalizedDeliveryRows): DeliveryKpis {
  return computeDeliveryKpiResult(rows).kpis;
}

export {
  computeDeliveryKpiResult,
  computeDeliveryKpis,
  computeDerived,
  validateDerivedReferencesBase,
};
