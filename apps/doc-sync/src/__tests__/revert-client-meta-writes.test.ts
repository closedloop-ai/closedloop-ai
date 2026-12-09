import { describe, expect, it } from "vitest";
import { Doc } from "yjs";
import {
  DOC_SYNC_META_MAP,
  revertClientMetaWrites,
  SEEDED_VERSION_KEY,
} from "../commands/version-seed";

const CONNECTION_ORIGIN = { source: "connection" } as const;
const LOCAL_ORIGIN = { source: "local" } as const;

function guardedDoc(): Doc {
  const doc = new Doc();
  revertClientMetaWrites(doc);
  return doc;
}

function seededVersion(doc: Doc): number | undefined {
  return doc.getMap<number>(DOC_SYNC_META_MAP).get(SEEDED_VERSION_KEY);
}

function writeMeta(
  doc: Doc,
  origin: unknown,
  edit: (meta: ReturnType<Doc["getMap"]>) => void
) {
  doc.transact(() => edit(doc.getMap(DOC_SYNC_META_MAP)), origin);
}

describe("revertClientMetaWrites", () => {
  it("deletes a key a connection added", () => {
    const doc = guardedDoc();

    writeMeta(doc, CONNECTION_ORIGIN, (meta) =>
      meta.set(SEEDED_VERSION_KEY, 99)
    );

    expect(seededVersion(doc)).toBeUndefined();
  });

  it("restores the old value of a key a connection changed", () => {
    const doc = guardedDoc();
    writeMeta(doc, LOCAL_ORIGIN, (meta) => meta.set(SEEDED_VERSION_KEY, 3));

    writeMeta(doc, CONNECTION_ORIGIN, (meta) =>
      meta.set(SEEDED_VERSION_KEY, 99)
    );

    expect(seededVersion(doc)).toBe(3);
  });

  it("restores a key a connection deleted", () => {
    const doc = guardedDoc();
    writeMeta(doc, LOCAL_ORIGIN, (meta) => meta.set(SEEDED_VERSION_KEY, 3));

    writeMeta(doc, CONNECTION_ORIGIN, (meta) =>
      meta.delete(SEEDED_VERSION_KEY)
    );

    expect(seededVersion(doc)).toBe(3);
  });

  it("keeps a write from a local origin", () => {
    const doc = guardedDoc();

    writeMeta(doc, LOCAL_ORIGIN, (meta) => meta.set(SEEDED_VERSION_KEY, 3));
    writeMeta(doc, LOCAL_ORIGIN, (meta) => meta.set(SEEDED_VERSION_KEY, 4));

    expect(seededVersion(doc)).toBe(4);
  });

  it("keeps a write whose origin is not a transaction origin object", () => {
    const doc = guardedDoc();

    writeMeta(doc, null, (meta) => meta.set(SEEDED_VERSION_KEY, 5));
    writeMeta(doc, "provider", (meta) => meta.set(SEEDED_VERSION_KEY, 6));

    expect(seededVersion(doc)).toBe(6);
  });
});
