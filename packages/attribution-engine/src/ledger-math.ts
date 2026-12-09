import {
  Harness,
  TokenKind,
  type Units,
  type UsageRecord,
  UsageSource,
} from "./model.ts";

export const CarryReason = {
  Setup: "setup",
  Continuous: "continuous",
  Rebuild: "cache_rebuild",
  Shrink: "context_shrank",
  Unledgered: "unledgered_prefix",
  Compaction: "compaction",
  Incomplete: "prior_context_unmeasured",
  CodexEstimate: "codex_context_estimate",
} as const;
export type CarryReason = (typeof CarryReason)[keyof typeof CarryReason];

export type Parts = { carry: Units; own: Units; overhead: Units };
export type PriorContext = {
  cached?: number;
  prompt?: number;
  output?: number;
  setup?: number;
};

type Classified = {
  parts: Parts;
  rebuild?: Units;
  reason: CarryReason;
  prior: PriorContext;
  unledgeredCacheRead?: number;
};

export function classifyRequest(
  harness: Harness,
  usage: UsageRecord,
  prior: PriorContext | undefined,
  compacted: boolean,
  retainedFromLog?: number
): Classified {
  if (usage.source === UsageSource.Advisor) {
    return {
      parts: { carry: {}, own: { ...usage.units }, overhead: {} },
      prior: prior ?? {},
      reason: CarryReason.Incomplete,
    };
  }
  if (harness === Harness.Codex) {
    return classifyCodex(usage.units, prior, compacted);
  }
  const passes = usage.passes ?? [usage.units];
  const parts: Parts = { carry: {}, own: {}, overhead: {} };
  const rebuild: Units = {};
  let reason: CarryReason = CarryReason.Incomplete;
  let context = prior;
  let unledgeredCacheRead = 0;
  for (const [index, pass] of passes.entries()) {
    const first = index === 0;
    const result = classifyClaude(
      pass,
      context,
      compacted && first,
      first ? retainedFromLog : undefined
    );
    for (const key of partKeys) {
      mergeUnits(parts[key], result.parts[key]);
    }
    if (result.rebuild) {
      mergeUnits(rebuild, result.rebuild);
    }
    reason = result.reason;
    context = result.prior;
    unledgeredCacheRead += result.unledgeredCacheRead ?? 0;
  }
  const measuredSearch = usage.units[TokenKind.WebSearch];
  if (measuredSearch !== undefined) {
    parts.own[TokenKind.WebSearch] = measuredSearch;
  } else if (parts.own[TokenKind.WebSearch] !== undefined) {
    delete parts.own[TokenKind.WebSearch];
  }
  return {
    parts,
    reason,
    prior: context ?? {},
    rebuild: Object.keys(rebuild).length ? rebuild : undefined,
    unledgeredCacheRead: unledgeredCacheRead || undefined,
  };
}

export function numberOf(units: Units, kinds: readonly TokenKind[]): number {
  return kinds.reduce((sum, kind) => sum + (units[kind] ?? 0), 0);
}

export function mergeUnits(target: Units, source: Units): void {
  for (const key of tokenKinds) {
    const amount = source[key];
    if (amount !== undefined) {
      target[key] = (target[key] ?? 0) + amount;
    }
  }
}

function classifyClaude(
  units: Units,
  prior: PriorContext | undefined,
  compacted: boolean,
  retainedFromLog: number | undefined
): Classified {
  const parts: Parts = { carry: {}, own: { ...units }, overhead: {} };
  const read = units.cache_read ?? 0;
  const write = numberOf(units, cacheWrites);
  const cached = read + write;
  const setup = prior?.setup ?? cached;
  const expected = prior?.cached;
  const reason = claudeReason(expected, read, cached, compacted);
  const retained =
    retainedFromLog ?? (compacted ? Math.min(setup, cached) : (expected ?? 0));
  const rewrite = Math.min(write, Math.max(0, retained - read));
  const context = {
    cached,
    setup: Math.min(setup, cached),
    output: units.output,
    prompt: cached + (units.input ?? 0),
  };
  const rebuild: Units = {};
  if (prior) {
    transfer(parts, TokenKind.CacheRead, read, "carry");
    const destinations = splitWhole(
      rewrite,
      cacheWrites.map((kind) => units[kind] ?? 0)
    );
    for (const [index, kind] of cacheWrites.entries()) {
      const amount = destinations[index] ?? 0;
      transfer(parts, kind, amount, "carry");
      if (amount > 0) {
        rebuild[kind] = amount;
      }
    }
  } else {
    for (const kind of cacheWrites) {
      transfer(parts, kind, units[kind] ?? 0, "overhead");
    }
    transfer(parts, TokenKind.CacheRead, read, "overhead");
  }
  return {
    parts,
    reason,
    prior: context,
    rebuild: Object.keys(rebuild).length ? rebuild : undefined,
    unledgeredCacheRead:
      reason === CarryReason.Unledgered ? read - (expected ?? 0) : undefined,
  };
}

function claudeReason(
  expected: number | undefined,
  read: number,
  cached: number,
  compacted: boolean
): CarryReason {
  if (expected === undefined) {
    return CarryReason.Setup;
  }
  if (compacted) {
    return CarryReason.Compaction;
  }
  if (cached < expected) {
    return CarryReason.Shrink;
  }
  if (read < expected) {
    return CarryReason.Rebuild;
  }
  return read > expected ? CarryReason.Unledgered : CarryReason.Continuous;
}

function classifyCodex(
  units: Units,
  prior: PriorContext | undefined,
  compacted: boolean
): Classified {
  const parts: Parts = { carry: {}, own: { ...units }, overhead: {} };
  const input = units.input ?? 0;
  const cached = units.cache_read ?? 0;
  const prompt = input + cached;
  if (prior) {
    transfer(parts, TokenKind.CacheRead, cached, "carry");
    if (!compacted && prior.prompt !== undefined) {
      transfer(
        parts,
        TokenKind.Input,
        Math.min(input, Math.max(0, prior.prompt - cached)),
        "carry"
      );
    }
  } else {
    transfer(parts, TokenKind.Input, input, "overhead");
    transfer(parts, TokenKind.CacheRead, cached, "overhead");
  }
  const reason = codexReason(cached, prior, compacted);
  const miss =
    reason === CarryReason.Rebuild ? parts.carry[TokenKind.Input] : undefined;
  return {
    parts,
    prior: { cached, output: units.output, prompt },
    reason,
    rebuild: miss ? { [TokenKind.Input]: miss } : undefined,
  };
}

function codexReason(
  read: number,
  prior: PriorContext | undefined,
  compacted: boolean
): CarryReason {
  if (!prior) {
    return CarryReason.Setup;
  }
  if (compacted) {
    return CarryReason.Compaction;
  }
  if (prior.prompt === undefined) {
    return CarryReason.Incomplete;
  }
  if (
    read >= Math.max(0, prior.prompt - 2048) &&
    read <= prior.prompt + (prior.output ?? 0)
  ) {
    return CarryReason.CodexEstimate;
  }
  return read < prior.prompt ? CarryReason.Rebuild : CarryReason.Unledgered;
}

function transfer(
  parts: Parts,
  kind: TokenKind,
  amount: number,
  part: "carry" | "overhead"
): void {
  if (amount > 0) {
    parts[part][kind] = amount;
    parts.own[kind] = (parts.own[kind] ?? 0) - amount;
  }
}

export function splitWhole(
  total: number,
  weights: readonly number[],
  rank: readonly number[] = []
): number[] {
  if (weights.length === 0) {
    return [];
  }
  const sum = weights.reduce((a, b) => a + b, 0);
  const integral =
    Number.isSafeInteger(total) &&
    Number.isSafeInteger(sum) &&
    weights.every(Number.isSafeInteger);
  if (!integral || sum <= 0) {
    return splitExact(total, weights, rank);
  }
  const shares = weights.map((weight, index) => ({
    ...integerShare(total, weight, sum),
    index,
  }));
  const out = shares.map(({ whole }) => whole);
  const rest = total - out.reduce((a, b) => a + b, 0);
  shares.sort(
    (a, b) => b.remainder - a.remainder || tieBreak(a.index, b.index, rank)
  );
  for (const share of shares.slice(0, rest)) {
    out[share.index] = share.whole + 1;
  }
  return out;
}

function tieBreak(
  left: number,
  right: number,
  rank: readonly number[]
): number {
  return (
    (rank[left] ?? Number.MAX_SAFE_INTEGER) -
      (rank[right] ?? Number.MAX_SAFE_INTEGER) || left - right
  );
}

function splitExact(
  total: number,
  weights: readonly number[],
  rank: readonly number[]
): number[] {
  const encodings = weights.map(encodeWeight);
  const base = encodings.reduce(
    (smallest, { significand, exponent }) =>
      significand === 0n ? smallest : Math.min(smallest, exponent),
    1024
  );
  const scaled = encodings.map(({ significand, exponent }) =>
    significand === 0n ? 0n : significand * 2n ** BigInt(exponent - base)
  );
  const sum = scaled.reduce((combined, weight) => combined + weight, 0n);
  const divisor = sum || BigInt(weights.length);
  const units = BigInt(total);
  const shares = scaled.map((weight, index) => {
    const numerator = units * (sum ? weight : 1n);
    return {
      whole: Number(numerator / divisor),
      remainder: numerator % divisor,
      index,
    };
  });
  const out = shares.map(({ whole }) => whole);
  const rest = total - out.reduce((sum, whole) => sum + whole, 0);
  shares.sort((left, right) => {
    if (left.remainder === right.remainder) {
      return tieBreak(left.index, right.index, rank);
    }
    return left.remainder > right.remainder ? -1 : 1;
  });
  for (const share of shares.slice(0, rest)) {
    out[share.index] = share.whole + 1;
  }
  return out;
}

function encodeWeight(weight: number) {
  weightBits.setFloat64(0, weight);
  const bits = weightBits.getBigUint64(0);
  const exponent = Number((bits / implicitWeightBit) % 2048n);
  const significand = bits % implicitWeightBit;
  return exponent === 0
    ? { exponent: -1074, significand }
    : {
        exponent: exponent - 1075,
        significand: significand + implicitWeightBit,
      };
}

function integerShare(total: number, weight: number, denominator: number) {
  const numerator = total * weight;
  if (Number.isSafeInteger(numerator)) {
    const remainder = numerator % denominator;
    return { whole: (numerator - remainder) / denominator, remainder };
  }
  const exact = BigInt(total) * BigInt(weight);
  const divisor = BigInt(denominator);
  return { whole: Number(exact / divisor), remainder: Number(exact % divisor) };
}

export const tokenKinds = Object.values(TokenKind);
export const cacheWrites = [
  TokenKind.CacheWrite5m,
  TokenKind.CacheWrite1h,
  TokenKind.CacheWriteUnknown,
];
export const promptKinds = [
  TokenKind.Input,
  TokenKind.CacheRead,
  ...cacheWrites,
];
const partKeys = ["carry", "own", "overhead"] as const;

const weightBits = new DataView(new ArrayBuffer(8));

const implicitWeightBit = 2n ** 52n;
