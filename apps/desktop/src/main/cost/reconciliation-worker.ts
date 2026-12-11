import { type BillingMode, isMeteredApi } from "../../shared/billing-mode.js";
import { computeTokenCost } from "../../shared/token-cost.js";
import type { VendorBilledEntry } from "./admin-billing.js";
import { computeDrift, sumMicroCents, usdToMicroCents } from "./cost-math.js";
import {
  type DriftCauseHint,
  rankDriftCauses,
} from "./reconciliation-cause-hint.js";
import type {
  ReconciliationRow,
  ReconciliationStore,
} from "./reconciliation-store.js";

const DRIFT_NOTICE_PCT = 5;

const DEFAULT_WINDOW_DAYS = 35;

export const OPENAI_DAY_GRAIN_MODEL = "(all openai models)";

export const ANTHROPIC_TOOLS_MODEL = "(server-side tools)";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type MeteredUsageRow = {
  sessionId: string;
  model: string;
  startedAt: string;
  billingMode: BillingMode;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type DriftNotice = {
  day: string;
  vendor: string;
  model: string;
  localEstimateMicroCents: number;
  vendorBilledMicroCents: number;
  driftMicroCents: number;
  driftPct: number | null;
  causes: DriftCauseHint[];
};

export type ReconciliationResult = {
  rowsWritten: number;
  notices: DriftNotice[];
  queriedVendors: string[];
};

type ReconciliationWindow = {
  fromDay: string;
  toDay: string;
};

export type ReconciliationDeps = {
  loadUsageRows: () => MeteredUsageRow[];
  fetchAnthropicBilled?: (query: {
    startingAt: string;
    endingAt: string;
  }) => Promise<VendorBilledEntry[]>;
  fetchOpenAiBilled?: (query: {
    startTime: number;
    endTime: number;
  }) => Promise<VendorBilledEntry[]>;
  store: Pick<ReconciliationStore, "upsert">;
  now?: () => Date;
};

type LocalCell = {
  day: string;
  vendor: string;
  model: string;
  microCents: number;
  hasCacheWriteTokens: boolean;
};

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function cellKey(day: string, vendor: string, model: string): string {
  return `${day}\u0000${vendor}\u0000${model}`;
}

function toUtcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseDate(value: string): Date | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function aggregateLocal(
  rows: readonly MeteredUsageRow[]
): Map<string, LocalCell> {
  const contributions = new Map<
    string,
    { cell: Omit<LocalCell, "microCents">; amounts: number[] }
  >();

  for (const row of rows) {
    if (!isMeteredApi(row.billingMode)) {
      continue;
    }
    const startedAt = parseDate(row.startedAt);
    if (!startedAt) {
      continue;
    }
    const cost = computeTokenCost({
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheWriteTokens: row.cacheWriteTokens,
      timestamp: startedAt,
    });
    if (!cost.priced || cost.provider == null || cost.costUsd == null) {
      continue;
    }

    const vendor = cost.provider;
    const day = toUtcDay(startedAt);
    const model = vendor === "openai" ? OPENAI_DAY_GRAIN_MODEL : row.model;
    const key = cellKey(day, vendor, model);

    let entry = contributions.get(key);
    if (!entry) {
      entry = {
        cell: { day, vendor, model, hasCacheWriteTokens: false },
        amounts: [],
      };
      contributions.set(key, entry);
    }
    entry.amounts.push(usdToMicroCents(cost.costUsd));
    if (row.cacheWriteTokens > 0) {
      entry.cell.hasCacheWriteTokens = true;
    }
  }

  const cells = new Map<string, LocalCell>();
  for (const [key, { cell, amounts }] of contributions) {
    cells.set(key, { ...cell, microCents: sumMicroCents(amounts) });
  }
  return cells;
}

function aggregateVendor(
  entries: readonly VendorBilledEntry[],
  vendor: string
): Map<string, { day: string; model: string; microCents: number }> {
  const contributions = new Map<
    string,
    { day: string; model: string; amounts: number[] }
  >();

  for (const entry of entries) {
    let model: string;
    if (vendor === "openai") {
      model = OPENAI_DAY_GRAIN_MODEL;
    } else if (entry.model == null) {
      model = ANTHROPIC_TOOLS_MODEL;
    } else {
      model = entry.model;
    }
    const key = cellKey(entry.day, vendor, model);
    let agg = contributions.get(key);
    if (!agg) {
      agg = { day: entry.day, model, amounts: [] };
      contributions.set(key, agg);
    }
    agg.amounts.push(entry.amountMicroCents);
  }

  const out = new Map<
    string,
    { day: string; model: string; microCents: number }
  >();
  for (const [key, { day, model, amounts }] of contributions) {
    out.set(key, { day, model, microCents: sumMicroCents(amounts) });
  }
  return out;
}

function shouldNotify(
  driftMicroCents: number,
  driftPct: number | null
): boolean {
  if (driftMicroCents === 0) {
    return false;
  }
  if (driftPct === null) {
    return true;
  }
  return Math.abs(driftPct) > DRIFT_NOTICE_PCT;
}

export async function runReconciliation(
  deps: ReconciliationDeps
): Promise<ReconciliationResult> {
  const now = deps.now ?? (() => new Date());
  const usageRows = deps.loadUsageRows();
  const local = aggregateLocal(usageRows);

  const allUsageDays = usageRows
    .filter((r) => isMeteredApi(r.billingMode))
    .map((r) => {
      const d = parseDate(r.startedAt);
      return d ? toUtcDay(d) : null;
    })
    .filter((d): d is string => d !== null);
  const window = computeWindow(allUsageDays);

  const queriedVendors = new Set<string>();
  const vendorCells = new Map<
    string,
    { day: string; model: string; microCents: number }
  >();
  if (window && deps.fetchAnthropicBilled) {
    queriedVendors.add("anthropic");
    const entries = await deps.fetchAnthropicBilled({
      startingAt: `${window.fromDay}T00:00:00Z`,
      endingAt: `${dayPlusOne(window.toDay)}T00:00:00Z`,
    });
    for (const [key, value] of aggregateVendor(entries, "anthropic")) {
      vendorCells.set(key, value);
    }
  }
  if (window && deps.fetchOpenAiBilled) {
    queriedVendors.add("openai");
    const entries = await deps.fetchOpenAiBilled({
      startTime: dayStartUnixSeconds(window.fromDay),
      endTime: dayStartUnixSeconds(dayPlusOne(window.toDay)),
    });
    for (const [key, value] of aggregateVendor(entries, "openai")) {
      vendorCells.set(key, value);
    }
  }

  const computedAt = now().toISOString();
  const rows: ReconciliationRow[] = [];
  const notices: DriftNotice[] = [];

  const allKeys = new Set<string>([...local.keys(), ...vendorCells.keys()]);
  for (const key of allKeys) {
    const localCell = local.get(key);
    const vendorCell = vendorCells.get(key);
    const coords = localCell ?? vendorCell;
    if (!coords) {
      continue;
    }
    const vendor = localCell?.vendor ?? vendorForKey(key);
    if (!queriedVendors.has(vendor)) {
      continue;
    }
    const day = coords.day;
    const model = coords.model;

    const localMicroCents = localCell?.microCents ?? 0;
    const vendorMicroCents = vendorCell?.microCents ?? 0;
    const { driftMicroCents, driftPct } = computeDrift(
      localMicroCents,
      vendorMicroCents
    );

    rows.push({
      day,
      vendor,
      model,
      localEstimateMicroCents: localMicroCents,
      vendorBilledMicroCents: vendorMicroCents,
      driftMicroCents,
      driftPct,
      computedAt,
    });

    if (shouldNotify(driftMicroCents, driftPct)) {
      const causes = rankDriftCauses({
        vendor,
        driftMicroCents,
        localMicroCents,
        vendorMicroCents,
        hasCacheWriteTokens: localCell?.hasCacheWriteTokens ?? false,
        hasServerSideToolUse:
          model === ANTHROPIC_TOOLS_MODEL ? true : undefined,
      });
      notices.push({
        day,
        vendor,
        model,
        localEstimateMicroCents: localMicroCents,
        vendorBilledMicroCents: vendorMicroCents,
        driftMicroCents,
        driftPct,
        causes,
      });
    }
  }

  const rowsWritten = deps.store.upsert(rows);
  return { rowsWritten, notices, queriedVendors: [...queriedVendors] };
}

function vendorForKey(key: string): string {
  return key.split("\u0000")[1] ?? "";
}

function computeWindow(days: readonly string[]): ReconciliationWindow | null {
  let fromDay: string | null = null;
  let toDay: string | null = null;
  for (const day of days) {
    if (!ISO_DAY_RE.test(day)) {
      continue;
    }
    if (fromDay === null || day < fromDay) {
      fromDay = day;
    }
    if (toDay === null || day > toDay) {
      toDay = day;
    }
  }
  if (fromDay === null || toDay === null) {
    return null;
  }
  return { fromDay, toDay };
}

function dayPlusOne(day: string): string {
  return toUtcDay(
    new Date(new Date(`${day}T00:00:00Z`).getTime() + MS_PER_DAY)
  );
}

function dayStartUnixSeconds(day: string): number {
  return Math.floor(new Date(`${day}T00:00:00Z`).getTime() / 1000);
}

export function reconciliationCutoffIso(
  now: Date,
  windowDays = DEFAULT_WINDOW_DAYS
): string {
  return new Date(now.getTime() - windowDays * MS_PER_DAY).toISOString();
}
