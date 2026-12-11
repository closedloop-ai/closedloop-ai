import { isBelowPgTimestampFloor } from "@repo/api/src/types/pg-timestamp-floor";
import type { DesktopAgentComponentsPayload } from "@/lib/desktop-agent-sessions-schema";

type SyncedComponent = DesktopAgentComponentsPayload["components"][number];
type SyncedComponentVariant = NonNullable<SyncedComponent["variants"]>[number];

export const ComponentTimestampField = {
  FirstSeenAt: "firstSeenAt",
  LastSeenAt: "lastSeenAt",
  UninstalledAt: "uninstalledAt",
  ContentFirstSeenAt: "contentFirstSeenAt",
  ScannedAt: "scannedAt",
  VariantFirstSeenAt: "variants.firstSeenAt",
  VariantLastSeenAt: "variants.lastSeenAt",
} as const;

export type ComponentTimestampField =
  (typeof ComponentTimestampField)[keyof typeof ComponentTimestampField];

export type DegradedTimestampTally = Partial<
  Record<ComponentTimestampField, number>
>;

const COMPONENT_TIMESTAMP_FIELDS = [
  ["firstSeenAt", ComponentTimestampField.FirstSeenAt],
  ["lastSeenAt", ComponentTimestampField.LastSeenAt],
  ["uninstalledAt", ComponentTimestampField.UninstalledAt],
  ["contentFirstSeenAt", ComponentTimestampField.ContentFirstSeenAt],
  ["scannedAt", ComponentTimestampField.ScannedAt],
] as const satisfies readonly (readonly [
  keyof SyncedComponent,
  ComponentTimestampField,
])[];

const VARIANT_TIMESTAMP_FIELDS = [
  ["firstSeenAt", ComponentTimestampField.VariantFirstSeenAt],
  ["lastSeenAt", ComponentTimestampField.VariantLastSeenAt],
] as const satisfies readonly (readonly [
  keyof SyncedComponentVariant,
  ComponentTimestampField,
])[];

type ListedTimestampField =
  | (typeof COMPONENT_TIMESTAMP_FIELDS)[number][1]
  | (typeof VARIANT_TIMESTAMP_FIELDS)[number][1];

export const componentTimestampFieldsCovered: Record<
  ComponentTimestampField,
  ListedTimestampField
> = {
  [ComponentTimestampField.FirstSeenAt]: ComponentTimestampField.FirstSeenAt,
  [ComponentTimestampField.LastSeenAt]: ComponentTimestampField.LastSeenAt,
  [ComponentTimestampField.UninstalledAt]:
    ComponentTimestampField.UninstalledAt,
  [ComponentTimestampField.ContentFirstSeenAt]:
    ComponentTimestampField.ContentFirstSeenAt,
  [ComponentTimestampField.ScannedAt]: ComponentTimestampField.ScannedAt,
  [ComponentTimestampField.VariantFirstSeenAt]:
    ComponentTimestampField.VariantFirstSeenAt,
  [ComponentTimestampField.VariantLastSeenAt]:
    ComponentTimestampField.VariantLastSeenAt,
};

function isUnstorableTimestamp(value: unknown): boolean {
  return (
    typeof value === "string" && isBelowPgTimestampFloor(Date.parse(value))
  );
}

function omitKeys<T extends object>(value: T, keys: ReadonlySet<string>): T {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !keys.has(key))
  ) as T;
}

function collectOffendingKeys(
  record: Record<string, unknown>,
  fields: readonly (readonly [string, ComponentTimestampField])[],
  tally: DegradedTimestampTally
): ReadonlySet<string> {
  const offending = new Set<string>();
  for (const [key, field] of fields) {
    if (isUnstorableTimestamp(record[key])) {
      offending.add(key);
      tally[field] = (tally[field] ?? 0) + 1;
    }
  }
  return offending;
}

function degradeVariant(
  variant: SyncedComponentVariant,
  tally: DegradedTimestampTally
): SyncedComponentVariant {
  const offending = collectOffendingKeys(
    variant,
    VARIANT_TIMESTAMP_FIELDS,
    tally
  );
  return offending.size === 0 ? variant : omitKeys(variant, offending);
}

function degradeVariants(
  variants: readonly SyncedComponentVariant[] | undefined,
  tally: DegradedTimestampTally
): { variants: SyncedComponentVariant[] | undefined; changed: boolean } {
  if (!variants || variants.length === 0) {
    return { variants: undefined, changed: false };
  }
  const next = variants.map((variant) => degradeVariant(variant, tally));
  const changed = next.some((variant, index) => variant !== variants[index]);
  return { variants: next, changed };
}

function degradeComponent(
  component: SyncedComponent,
  tally: DegradedTimestampTally
): SyncedComponent {
  const offending = collectOffendingKeys(
    component,
    COMPONENT_TIMESTAMP_FIELDS,
    tally
  );
  const variants = degradeVariants(component.variants, tally);
  if (offending.size === 0 && !variants.changed) {
    return component;
  }
  const next =
    offending.size === 0 ? { ...component } : omitKeys(component, offending);
  if (variants.changed) {
    next.variants = variants.variants;
  }
  return next;
}

export function degradeUnstorableComponentTimestamps(
  components: readonly SyncedComponent[]
): { components: SyncedComponent[]; degraded: DegradedTimestampTally } {
  const degraded: DegradedTimestampTally = {};
  return {
    components: components.map((component) =>
      degradeComponent(component, degraded)
    ),
    degraded,
  };
}
