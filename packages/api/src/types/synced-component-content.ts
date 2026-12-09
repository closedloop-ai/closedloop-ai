export const SYNCED_COMPONENT_CONTENT_MAX_CHARS = 262_144;

export const SYNCED_COMPONENT_CONTENT_MAX_BYTES = 98_304;

export const SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES = 131_072;

export function serializedJsonUtf8ByteSize(value: string): number {
  let total = 0;
  for (const codePoint of value) {
    const cp = codePoint.codePointAt(0) as number;
    if (cp >= 0xd8_00 && cp <= 0xdf_ff) {
      total += 6;
      continue;
    }
    if (cp === 0x22 || cp === 0x5c) {
      total += 2;
      continue;
    }
    if (cp < 0x20) {
      total +=
        cp === 0x08 || cp === 0x09 || cp === 0x0a || cp === 0x0c || cp === 0x0d
          ? 2
          : 6;
      continue;
    }
    if (cp < 0x80) {
      total += 1;
    } else if (cp < 0x8_00) {
      total += 2;
    } else if (cp < 0x1_00_00) {
      total += 3;
    } else {
      total += 4;
    }
  }
  return total;
}

export type SyncedComponentVariant = {
  contentHash: string;
  content: string;
  format?: string | null;
  firstSeenAt?: string | null;
  lastSeenAt?: string | null;
  usageScopeHash?: string;
};

export const SYNCED_COMPONENT_VARIANTS_MAX = 8;

export const SYNCED_COMPONENT_VARIANTS_MAX_SERIALIZED_BYTES = 65_536;

export const SYNCED_COMPONENT_MAX_SERIALIZED_BYTES = 253_952;

export const SYNCED_COMPONENT_VARIANTS_BUDGET_HEADROOM_BYTES = 4096;

export type SyncedComponentVariantsEnvelope = {
  variants?: SyncedComponentVariant[];
  variantsTruncated?: boolean;
  variantsTruncatedReason?: string | null;
};

export const SyncedComponentVariantsTruncatedReason = {
  FamilyCap: "family_cap",
  ByteBudget: "byte_budget",
} as const;

export type SyncedComponentVariantsTruncatedReason =
  (typeof SyncedComponentVariantsTruncatedReason)[keyof typeof SyncedComponentVariantsTruncatedReason];
