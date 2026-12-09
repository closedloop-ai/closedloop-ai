export const ChannelKind = {
  Comments: "comments",
  Branches: "branches",
  Document: "document",
  DocumentVersions: "document-versions",
  Notifications: "notifications",
} as const;
export type ChannelKind = (typeof ChannelKind)[keyof typeof ChannelKind];

export const MAX_CHANNEL_ADDRESS_BYTES = 256;

export const CHANNEL_SEGMENT_SEPARATOR = ":";

export type ParsedChannelAddress = {
  kind: string;
  orgId: string;
  scope: string[];
};

export function parseChannelAddress(
  address: string
): ParsedChannelAddress | null {
  if (utf8ByteLength(address) > MAX_CHANNEL_ADDRESS_BYTES) {
    return null;
  }
  const [kind, orgId, ...scope] = address.split(CHANNEL_SEGMENT_SEPARATOR);
  if (kind === undefined || !CHANNEL_KIND_PATTERN.test(kind)) {
    return null;
  }
  if (orgId === undefined || !ORG_ID_PATTERN.test(orgId)) {
    return null;
  }
  if (
    scope.length === 0 ||
    !scope.every((segment) => SCOPE_SEGMENT_PATTERN.test(segment))
  ) {
    return null;
  }
  return { kind, orgId, scope };
}

export function formatChannelAddress(
  kind: ChannelKind,
  orgId: string,
  scope: readonly string[]
): string {
  const address = [kind, orgId, ...scope].join(CHANNEL_SEGMENT_SEPARATOR);
  if (parseChannelAddress(address) === null) {
    throw new Error("Invalid realtime channel address");
  }
  return address;
}

export function utf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).byteLength;
}

export function isChannelOrgId(value: string): boolean {
  return ORG_ID_PATTERN.test(value);
}

const CHANNEL_KIND_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const ORG_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SCOPE_SEGMENT_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const UTF8_ENCODER = new TextEncoder();
