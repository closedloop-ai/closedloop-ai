import {
  type CollectorGuardFinding,
  CollectorVendoringLedgerPath,
  classifyReasonedSubjects,
  isRecord,
} from "./collector-codegen-common";

export const CollectorKeyVendoring = {
  Vendored: "vendored",
  Pending: "pending",
  KeylessExcluded: "keylessExcluded",
} as const;
export type CollectorKeyVendoring =
  (typeof CollectorKeyVendoring)[keyof typeof CollectorKeyVendoring];

export const KEY_LEDGER_FIELD: Record<CollectorKeyVendoring, string> = {
  [CollectorKeyVendoring.Vendored]: "vendoredKeys",
  [CollectorKeyVendoring.Pending]: "pendingVendoringKeys",
  [CollectorKeyVendoring.KeylessExcluded]: "keylessExcludedKeys",
};

export const KeylessExcludedField =
  KEY_LEDGER_FIELD[CollectorKeyVendoring.KeylessExcluded];

export type CollectorKeyLedger = {
  keylessExcludedKeys: ReadonlyMap<string, string>;
  pendingVendoringKeys: readonly string[];
  vendoredKeys: readonly string[];
};

const KEYS_IN_STATE: Record<
  CollectorKeyVendoring,
  (ledger: CollectorKeyLedger) => readonly string[]
> = {
  [CollectorKeyVendoring.Vendored]: (ledger) => ledger.vendoredKeys,
  [CollectorKeyVendoring.Pending]: (ledger) => ledger.pendingVendoringKeys,
  [CollectorKeyVendoring.KeylessExcluded]: (ledger) => [
    ...ledger.keylessExcludedKeys.keys(),
  ],
};

const STANDING_WARNING: Record<
  CollectorKeyVendoring,
  ((keys: readonly string[]) => string) | undefined
> = {
  [CollectorKeyVendoring.Vendored]: undefined,
  [CollectorKeyVendoring.KeylessExcluded]: undefined,
  [CollectorKeyVendoring.Pending]: (keys) =>
    `Telemetry attribute(s) parked ahead of the deployed collector, so an event carrying them on the keyless OTLP lane is stripped before reaching Datadog: ${keys.join(", ")}. Vendor the regenerated \`collector/keyless-telemetry-redaction.yaml\` into infrastructure \`collector/config.yaml\`, then move the key(s) into "${KEY_LEDGER_FIELD[CollectorKeyVendoring.Vendored]}" in ${CollectorVendoringLedgerPath}.`,
};

export const CollectorKeyVendoringStates: readonly CollectorKeyVendoring[] =
  Object.keys(KEYS_IN_STATE) as CollectorKeyVendoring[];

export function keysInState(
  ledger: CollectorKeyLedger,
  state: CollectorKeyVendoring
): readonly string[] {
  return KEYS_IN_STATE[state](ledger);
}

export function declaredKeys(ledger: CollectorKeyLedger): string[] {
  return CollectorKeyVendoringStates.flatMap((state) => [
    ...keysInState(ledger, state),
  ]);
}

export function collectorKeyVendoringWarnings(
  ledger: CollectorKeyLedger
): string[] {
  return CollectorKeyVendoringStates.flatMap((state) => {
    const warn = STANDING_WARNING[state];
    const keys = [...keysInState(ledger, state)].sort();
    return warn && keys.length > 0 ? [warn(keys)] : [];
  });
}

const SHAPE_HINT = `"${KeylessExcludedField}" maps each attribute key with NO producer on the keyless OTLP lane to the reason it has none — which lane carries it instead, and, REQUIRED and checked, the \`ISS-<number>\` that established that.`;

export function parseKeylessExcluded(
  ledger: Record<string, unknown>,
  findings: CollectorGuardFinding[]
): ReadonlyMap<string, string> | undefined {
  const field = ledger[KeylessExcludedField];
  if (field === undefined) {
    return new Map();
  }
  if (!isRecord(field)) {
    findings.push({
      file: CollectorVendoringLedgerPath,
      message: `"${KeylessExcludedField}" must be an object, so each excluded key carries its reason. ${SHAPE_HINT}`,
    });
    return undefined;
  }

  const classified = classifyReasonedSubjects(field);

  if (classified.unreasoned.length > 0) {
    findings.push({
      file: CollectorVendoringLedgerPath,
      message: `Keyless-excluded key(s) with no stated reason, so nothing says why the redaction allow-list is not where they live: ${classified.unreasoned.join(", ")}. ${SHAPE_HINT}`,
    });
  }

  if (classified.unrouted.length > 0) {
    findings.push({
      file: CollectorVendoringLedgerPath,
      message: `Keyless-excluded key(s) whose reason names no ticket, so a reader who doubts the exclusion has nowhere to go — and this state prints nothing on any run, so nothing else will ever raise it: ${classified.unrouted.join(", ")}. ${SHAPE_HINT}`,
    });
  }

  return classified.all;
}
