import { AsyncLocalStorage } from "node:async_hooks";

export type FeatureFlagRequestScope = {
  readonly distinctId: string;
  readonly overrides: () => Promise<Readonly<Record<string, boolean>> | null>;
  readonly checkedKeys: Set<string>;
};

export function runWithFeatureFlagRequestScope<T>(
  scope: FeatureFlagRequestScope,
  handler: () => Promise<T>
): Promise<T> {
  return storage().run(scope, handler);
}

export function currentFeatureFlagRequestScope():
  | FeatureFlagRequestScope
  | undefined {
  return storage().getStore();
}

const MAX_CHECKED_KEYS = 500;

export function recordCheckedServerFeatureFlag(key: string): void {
  const checked = currentFeatureFlagRequestScope()?.checkedKeys;
  if (checked && checked.size < MAX_CHECKED_KEYS) {
    checked.add(key);
  }
}

const FEATURE_FLAG_REQUEST_SCOPE_STORAGE = Symbol.for(
  "closedloop.api.featureFlagRequestScopeStorage"
);

type ScopeGlobal = typeof globalThis & {
  [FEATURE_FLAG_REQUEST_SCOPE_STORAGE]?: AsyncLocalStorage<FeatureFlagRequestScope>;
};

function storage(): AsyncLocalStorage<FeatureFlagRequestScope> {
  const slot = globalThis as ScopeGlobal;
  slot[FEATURE_FLAG_REQUEST_SCOPE_STORAGE] ??= new AsyncLocalStorage();
  return slot[FEATURE_FLAG_REQUEST_SCOPE_STORAGE];
}
