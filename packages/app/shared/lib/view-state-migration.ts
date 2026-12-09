export type ViewStateMigrationStep<TValue> = {
  version: number;
  apply: (value: TValue) => TValue;
};

export type ViewStateMigrationSpec<TValue> = {
  currentVersion: number;
  steps: readonly ViewStateMigrationStep<TValue>[];
};

export function runViewStateMigration<TValue>(
  spec: ViewStateMigrationSpec<TValue>,
  value: TValue,
  fromVersion: number
): { value: TValue; version: number } {
  if (fromVersion >= spec.currentVersion) {
    return { value, version: fromVersion };
  }
  let migrated = value;
  for (const step of spec.steps) {
    if (fromVersion < step.version) {
      migrated = step.apply(migrated);
    }
  }
  return { value: migrated, version: spec.currentVersion };
}
