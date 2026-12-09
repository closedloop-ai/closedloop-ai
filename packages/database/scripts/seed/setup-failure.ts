export const SeedSetupFailureMarker = {
  SchemaGuard: "seed_schema_guard_failed",
  Bootstrap: "seed_bootstrap_failed",
} as const;
export type SeedSetupFailureMarker =
  (typeof SeedSetupFailureMarker)[keyof typeof SeedSetupFailureMarker];
