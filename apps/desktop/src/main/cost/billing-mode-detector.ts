import { existsSync } from "node:fs";
import { homedir } from "node:os";

import {
  type BillingMode,
  type BillingModeDetectionDeps,
  detectBillingModeForHarness,
  normalizeBillingMode,
} from "../../shared/billing-mode.js";
import { computeTokenCost } from "../../shared/token-cost.js";
import {
  anthropicKeychainService,
  hasKeychainCredentialCached,
  hasKeychainCredentialNonBlocking,
} from "./anthropic-keychain.js";

const PRICED_MODEL_CACHE_MAX = 512;
const pricedModelCache = new Map<string, boolean>();

function isPricedModel(model: string): boolean {
  const cached = pricedModelCache.get(model);
  if (cached !== undefined) {
    return cached;
  }
  const priced = safe(
    () =>
      computeTokenCost({
        model,
        inputTokens: 1,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }).priced
  );
  const result = priced === true;
  if (pricedModelCache.size >= PRICED_MODEL_CACHE_MAX) {
    pricedModelCache.clear();
  }
  pricedModelCache.set(model, result);
  return result;
}

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return;
  }
}

function credentialDeps(model?: string | null): BillingModeDetectionDeps {
  return {
    model,
    isPricedModel,
    env: process.env,
    fileExists: (p: string): boolean => existsSync(p),
    homeDir: homedir(),
  };
}

function realDeps(model?: string | null): BillingModeDetectionDeps {
  return {
    ...credentialDeps(model),
    hasKeychainCredential: (configDir: string | null): boolean =>
      hasKeychainCredentialCached(anthropicKeychainService(configDir)),
  };
}

export function detectBillingMode(
  harness: string,
  model?: string | null
): BillingMode {
  return detectBillingModeForHarness(harness, realDeps(model));
}

export function detectBillingModeNonBlocking(
  harness: string,
  model?: string | null
): BillingMode | Promise<BillingMode> {
  const deps = { ...credentialDeps(model), env: { ...process.env } };
  const keychain: { probe?: Promise<boolean> } = {};
  const mode = detectBillingModeForHarness(harness, {
    ...deps,
    hasKeychainCredential: (configDir: string | null): boolean => {
      const answer = hasKeychainCredentialNonBlocking(
        anthropicKeychainService(configDir)
      );
      if (typeof answer === "boolean") {
        return answer;
      }
      keychain.probe = answer;
      return false;
    },
  });
  const { probe } = keychain;
  if (probe === undefined) {
    return mode;
  }
  return probe.then((present) =>
    detectBillingModeForHarness(harness, {
      ...deps,
      hasKeychainCredential: (): boolean => present,
    })
  );
}

type BillingModeRowInput = {
  billingMode: unknown;
  harness: string | null;
  model?: string | null;
};

export function resolveBillingMode(input: BillingModeRowInput): BillingMode {
  const stored = normalizeBillingMode(input.billingMode);
  if (stored !== "unknown") {
    return stored;
  }
  return detectBillingMode(input.harness ?? "", input.model);
}

export function resolveBillingModeNonBlocking(
  input: BillingModeRowInput
): BillingMode | Promise<BillingMode> {
  const stored = normalizeBillingMode(input.billingMode);
  if (stored !== "unknown") {
    return stored;
  }
  return detectBillingModeNonBlocking(input.harness ?? "", input.model);
}

export async function resolveBillingModesNonBlocking(
  rows: readonly BillingModeRowInput[]
): Promise<BillingMode[]> {
  const byCombination = new Map<string, BillingMode | Promise<BillingMode>>();
  const keys = rows.map((row) => {
    const key = JSON.stringify([row.billingMode, row.harness, row.model]);
    if (!byCombination.has(key)) {
      byCombination.set(key, resolveBillingModeNonBlocking(row));
    }
    return key;
  });
  const answers = await Promise.all(byCombination.values());
  const resolved = new Map(
    [...byCombination.keys()].map((key, index) => [key, answers[index]])
  );
  return keys.map((key) => requireResolvedMode(resolved.get(key), key));
}

export function billingModeAt(
  modes: readonly BillingMode[],
  index: number
): BillingMode {
  return requireResolvedMode(modes[index], `row ${index} of ${modes.length}`);
}

function requireResolvedMode(
  mode: BillingMode | undefined,
  where: string
): BillingMode {
  if (mode === undefined) {
    throw new Error(`billing-mode batch lost row alignment at ${where}`);
  }
  return mode;
}
