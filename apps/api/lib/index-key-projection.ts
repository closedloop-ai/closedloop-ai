import { createHash } from "node:crypto";

export const INDEX_KEY_PROJECTED_METRIC = "desktop.sync.index_key_projected";

export const INDEX_KEY_PROJECTION_MARKER = "~idxsha256:";

export const INDEX_KEY_MAX_BYTES = 512;

const DIGEST_HEX_LENGTH = 64;

export const INDEX_KEY_MIN_BYTES =
  INDEX_KEY_PROJECTION_MARKER.length + DIGEST_HEX_LENGTH;

const PROJECTED_INDEX_KEY_SHAPE = new RegExp(
  `${INDEX_KEY_PROJECTION_MARKER}[0-9a-f]{${DIGEST_HEX_LENGTH}}$`
);

export type IndexKeyProjection = {
  value: string;
  projected: boolean;
};

export function projectIndexKey(
  value: string,
  maxBytes: number = INDEX_KEY_MAX_BYTES
): IndexKeyProjection {
  if (maxBytes < INDEX_KEY_MIN_BYTES) {
    throw new Error(
      `index-key budget ${maxBytes} is below the ${INDEX_KEY_MIN_BYTES} bytes a projected value needs to stay injective`
    );
  }
  if (utf8ByteLength(value) <= maxBytes && !isReservedIndexKey(value)) {
    return { value, projected: false };
  }
  const digest = createHash("sha256")
    .update(toLosslessBytes(value))
    .digest("hex");
  const head = truncateToUtf8Bytes(
    value,
    maxBytes - INDEX_KEY_PROJECTION_MARKER.length - DIGEST_HEX_LENGTH
  );
  return {
    value: `${head}${INDEX_KEY_PROJECTION_MARKER}${digest}`,
    projected: true,
  };
}

export function projectNullableIndexKey(value: string | null | undefined): {
  value: string | null;
  projected: boolean;
} {
  if (value == null) {
    return { value: null, projected: false };
  }
  return projectIndexKey(value);
}

export function countProjected(
  ...projections: readonly { projected: boolean }[]
): number {
  let total = 0;
  for (const projection of projections) {
    if (projection.projected) {
      total += 1;
    }
  }
  return total;
}

export function indexKeyCandidates(
  value: string,
  maxBytes: number = INDEX_KEY_MAX_BYTES
): string[] {
  const projection = projectIndexKey(value, maxBytes);
  if (!projection.projected || hasProjectedIndexKeyShape(value)) {
    return [projection.value];
  }
  return [projection.value, value];
}

export function resolveStoredIndexKey(
  value: string,
  storedKey: string | null | undefined
): IndexKeyProjection {
  const projection = projectIndexKey(value);
  if (storedKey == null) {
    return projection;
  }
  return {
    value: storedKey,
    projected: projection.projected && storedKey === projection.value,
  };
}

function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

function toLosslessBytes(value: string): Buffer {
  return Buffer.from(value, "utf16le");
}

function truncateToUtf8Bytes(value: string, maxBytes: number): string {
  let used = 0;
  let out = "";
  for (const codePoint of value) {
    const size = Buffer.byteLength(codePoint, "utf8");
    if (used + size > maxBytes) {
      break;
    }
    used += size;
    out += codePoint;
  }
  return out;
}

export function isReservedIndexKey(value: string): boolean {
  return value.includes(INDEX_KEY_PROJECTION_MARKER);
}

export function hasProjectedIndexKeyShape(value: string): boolean {
  return PROJECTED_INDEX_KEY_SHAPE.test(value);
}

export function storedIndexKeyCandidates(storedKey: string): string[] {
  if (hasProjectedIndexKeyShape(storedKey)) {
    return [storedKey];
  }
  const projection = projectIndexKey(storedKey);
  if (!projection.projected) {
    return [storedKey];
  }
  return [storedKey, projection.value];
}

export function projectedIndexKeyHead(value: string): string {
  const markerAt = value.lastIndexOf(INDEX_KEY_PROJECTION_MARKER);
  return markerAt === -1 ? value : value.slice(0, markerAt);
}
