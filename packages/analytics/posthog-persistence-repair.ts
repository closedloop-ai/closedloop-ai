import { redactAnalyticsUrl } from "./redact-analytics-url";

export const PersistedPersonInfoKey = {
  ClientSessionProps: "$client_session_props",
  InitialPersonInfo: "$initial_person_info",
} as const;
export type PersistedPersonInfoKey =
  (typeof PersistedPersonInfoKey)[keyof typeof PersistedPersonInfoKey];

export const ANALYTICS_PERSISTENCE_REPAIRED_EVENT =
  "analytics_persistence_repaired";

export type DroppedPersonInfoField = {
  field: RepairablePersonInfoField;
  valueType: string;
};

export type PersistedPersonInfoRepair = {
  key: PersistedPersonInfoKey;
  value: Record<string, unknown>;
  dropped: DroppedPersonInfoField[];
  redacted: PersonInfoStringField[];
};

const PERSON_INFO_STRING_FIELDS = ["r", "u"] as const;
type PersonInfoStringField = (typeof PERSON_INFO_STRING_FIELDS)[number];

const CLIENT_SESSION_PROPS_FIELD = "props";
type RepairablePersonInfoField =
  | PersonInfoStringField
  | typeof CLIENT_SESSION_PROPS_FIELD;

type PersonInfoFieldRepair = Omit<PersistedPersonInfoRepair, "key">;

function isPersistedRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function repairPersonInfoFields(
  record: Record<string, unknown>
): PersonInfoFieldRepair | undefined {
  const dropped: DroppedPersonInfoField[] = [];
  const redacted: PersonInfoStringField[] = [];
  const value = { ...record };
  for (const field of PERSON_INFO_STRING_FIELDS) {
    const stored = value[field];
    if (stored === undefined) {
      continue;
    }
    if (typeof stored !== "string") {
      dropped.push({ field, valueType: typeof stored });
      delete value[field];
      continue;
    }
    const scrubbed = redactAnalyticsUrl(stored);
    if (scrubbed !== stored) {
      value[field] = scrubbed;
      redacted.push(field);
    }
  }
  if (dropped.length === 0 && redacted.length === 0) {
    return undefined;
  }
  return { value, dropped, redacted };
}

function repairInitialPersonInfo(
  stored: unknown
): PersistedPersonInfoRepair | undefined {
  if (!isPersistedRecord(stored)) {
    return undefined;
  }
  const repaired = repairPersonInfoFields(stored);
  if (!repaired) {
    return undefined;
  }
  return { key: PersistedPersonInfoKey.InitialPersonInfo, ...repaired };
}

function repairClientSessionProps(
  stored: unknown
): PersistedPersonInfoRepair | undefined {
  if (!isPersistedRecord(stored)) {
    return undefined;
  }
  const props = stored[CLIENT_SESSION_PROPS_FIELD];
  if (!isPersistedRecord(props)) {
    return dropHazardousProps(stored, props);
  }
  const repaired = repairPersonInfoFields(props);
  if (!repaired) {
    return undefined;
  }
  return {
    key: PersistedPersonInfoKey.ClientSessionProps,
    value: { ...stored, [CLIENT_SESSION_PROPS_FIELD]: repaired.value },
    dropped: repaired.dropped,
    redacted: repaired.redacted,
  };
}

function dropHazardousProps(
  stored: Record<string, unknown>,
  props: unknown
): PersistedPersonInfoRepair | undefined {
  if (!props || typeof props === "object") {
    return undefined;
  }
  const value = { ...stored };
  delete value[CLIENT_SESSION_PROPS_FIELD];
  return {
    key: PersistedPersonInfoKey.ClientSessionProps,
    value,
    dropped: [{ field: CLIENT_SESSION_PROPS_FIELD, valueType: typeof props }],
    redacted: [],
  };
}

export const PERSISTED_PERSON_INFO_SITES: readonly {
  key: PersistedPersonInfoKey;
  repair: (stored: unknown) => PersistedPersonInfoRepair | undefined;
}[] = [
  {
    key: PersistedPersonInfoKey.ClientSessionProps,
    repair: repairClientSessionProps,
  },
  {
    key: PersistedPersonInfoKey.InitialPersonInfo,
    repair: repairInitialPersonInfo,
  },
];
