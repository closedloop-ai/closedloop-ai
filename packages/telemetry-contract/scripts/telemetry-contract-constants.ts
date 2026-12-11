export const TelemetryContractPath = {
  PackageRoot: "packages/telemetry-contract",
  PackageManifest: "packages/telemetry-contract/package.json",
  AttributesSource: "packages/telemetry-contract/src/attributes.ts",
  JsonSchemaParity: "packages/telemetry-contract/scripts/check-json-schemas.ts",
  CollectorAllowlistManifest:
    "packages/telemetry-contract/collector/allowed-attributes.json",
  CollectorRedactionFragment:
    "packages/telemetry-contract/collector/keyless-telemetry-redaction.yaml",
  CollectorPosthogRoutingManifest:
    "packages/telemetry-contract/collector/posthog-product-signals.json",
  CollectorPosthogRoutingFragment:
    "packages/telemetry-contract/collector/keyless-telemetry-posthog-routing.yaml",
  CollectorPosthogIdentityManifest:
    "packages/telemetry-contract/collector/posthog-identity-transform.json",
  CollectorPosthogIdentityFragment:
    "packages/telemetry-contract/collector/keyless-telemetry-posthog-identity.yaml",
  CollectorPosthogRoutingGenerator:
    "packages/telemetry-contract/scripts/generate-collector-posthog-routing.ts",
} as const;
export type TelemetryContractPath =
  (typeof TelemetryContractPath)[keyof typeof TelemetryContractPath];

export const CompatibilityMappingField = {
  Producer: "producer",
  SourceField: "sourceField",
  Reason: "reason",
} as const;
export type CompatibilityMappingField =
  (typeof CompatibilityMappingField)[keyof typeof CompatibilityMappingField];

export const RequiredCompatibilityMappingFields = [
  CompatibilityMappingField.Producer,
  CompatibilityMappingField.SourceField,
  CompatibilityMappingField.Reason,
] as const satisfies readonly CompatibilityMappingField[];
