import Store from "electron-store";

export type ReconciliationRow = {
  day: string;
  vendor: string;
  model: string;
  localEstimateMicroCents: number;
  vendorBilledMicroCents: number;
  driftMicroCents: number;
  driftPct: number | null;
  computedAt: string;
};

type ReconciliationStoreSchema = {
  rows: ReconciliationRow[];
};

export type ReconciliationStoreOptions = {
  cwd?: string;
  name?: string;
  retentionDays?: number;
  maxEntries?: number;
  now?: () => Date;
};

export type ReconciliationQuery = {
  from?: string;
  to?: string;
  vendor?: string;
};

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function asSafeInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : null;
}

function rowKey(
  row: Pick<ReconciliationRow, "day" | "vendor" | "model">
): string {
  return `${row.day}\u0000${row.vendor}\u0000${row.model}`;
}

function toUtcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function sanitizeRow(value: unknown): ReconciliationRow | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const r = value as Record<string, unknown>;
  if (typeof r.day !== "string" || !ISO_DAY_RE.test(r.day)) {
    return null;
  }
  if (typeof r.vendor !== "string" || r.vendor.length === 0) {
    return null;
  }
  if (typeof r.model !== "string" || r.model.length === 0) {
    return null;
  }
  const localEstimateMicroCents = asSafeInt(r.localEstimateMicroCents);
  const vendorBilledMicroCents = asSafeInt(r.vendorBilledMicroCents);
  const driftMicroCents = asSafeInt(r.driftMicroCents);
  if (
    localEstimateMicroCents === null ||
    vendorBilledMicroCents === null ||
    driftMicroCents === null
  ) {
    return null;
  }
  const driftPct =
    r.driftPct === null
      ? null
      : typeof r.driftPct === "number" && Number.isFinite(r.driftPct)
        ? r.driftPct
        : undefined;
  if (driftPct === undefined) {
    return null;
  }
  if (typeof r.computedAt !== "string" || r.computedAt.length === 0) {
    return null;
  }
  return {
    day: r.day,
    vendor: r.vendor,
    model: r.model,
    localEstimateMicroCents,
    vendorBilledMicroCents,
    driftMicroCents,
    driftPct,
    computedAt: r.computedAt,
  };
}

function compareRows(a: ReconciliationRow, b: ReconciliationRow): number {
  if (a.day !== b.day) {
    return a.day < b.day ? 1 : -1;
  }
  if (a.vendor !== b.vendor) {
    return a.vendor < b.vendor ? -1 : 1;
  }
  if (a.model !== b.model) {
    return a.model < b.model ? -1 : 1;
  }
  return 0;
}

export class ReconciliationStore {
  private readonly store: Store<ReconciliationStoreSchema>;
  private readonly retentionDays: number;
  private readonly maxEntries: number;
  private readonly now: () => Date;
  private rows: ReconciliationRow[];

  constructor(options?: ReconciliationStoreOptions) {
    this.retentionDays = options?.retentionDays ?? 90;
    this.maxEntries = options?.maxEntries ?? 5000;
    this.now = options?.now ?? (() => new Date());
    this.store = new Store<ReconciliationStoreSchema>({
      name: options?.name ?? "desktop-cost-reconciliation",
      cwd: options?.cwd,
      defaults: { rows: [] },
    });

    const persisted = this.store.get("rows", []);
    const raw = Array.isArray(persisted) ? persisted : [];
    const sanitized: ReconciliationRow[] = [];
    for (const candidate of raw) {
      const clean = sanitizeRow(candidate);
      if (clean) {
        sanitized.push(clean);
      }
    }
    const pruned = this.prune(sanitized);
    this.rows = pruned;
    if (pruned.length !== raw.length) {
      this.persist();
    }
  }

  upsert(incoming: readonly ReconciliationRow[]): number {
    const byKey = new Map<string, ReconciliationRow>();
    for (const row of this.rows) {
      byKey.set(rowKey(row), row);
    }
    let written = 0;
    for (const candidate of incoming) {
      const clean = sanitizeRow(candidate);
      if (!clean) {
        continue;
      }
      byKey.set(rowKey(clean), clean);
      written += 1;
    }
    this.rows = this.prune([...byKey.values()]);
    this.persist();
    return written;
  }

  list(query?: ReconciliationQuery): ReconciliationRow[] {
    const from = query?.from;
    const to = query?.to;
    const vendor = query?.vendor;
    return this.rows
      .filter((row) => {
        if (from && row.day < from) {
          return false;
        }
        if (to && row.day > to) {
          return false;
        }
        if (vendor && row.vendor !== vendor) {
          return false;
        }
        return true;
      })
      .sort(compareRows);
  }

  clear(): void {
    this.rows = [];
    this.persist();
  }

  private prune(rows: ReconciliationRow[]): ReconciliationRow[] {
    const cutoff = toUtcDay(
      new Date(this.now().getTime() - this.retentionDays * MS_PER_DAY)
    );
    const withinRetention = rows.filter((row) => row.day >= cutoff);
    if (withinRetention.length <= this.maxEntries) {
      return withinRetention;
    }
    return [...withinRetention].sort(compareRows).slice(0, this.maxEntries);
  }

  private persist(): void {
    this.store.set("rows", this.rows);
  }
}
