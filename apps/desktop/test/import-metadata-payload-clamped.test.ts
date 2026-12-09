import assert from "node:assert/strict";
import { test } from "vitest";
import {
  Harness,
  type NormalizedSession,
} from "../src/main/collectors/types.js";
import { buildImportMetadata } from "../src/main/database/import-metadata-builders.js";
import { makeSession } from "./normalized-session-test-utils.js";

function metadataOf(session: NormalizedSession): Record<string, unknown> {
  return JSON.parse(buildImportMetadata(session, Harness.Claude)) as Record<
    string,
    unknown
  >;
}

test("a clamped session persists payloadClamped into the metadata blob", () => {
  const metadata = metadataOf({
    ...makeSession({ sessionId: "clamped" }),
    payloadClamped: true,
  });

  assert.equal(metadata.payloadClamped, true);
});

test("an unclamped session's metadata blob is unchanged, key and all", () => {
  const session = makeSession({ sessionId: "intact" });

  const metadata = metadataOf(session);

  assert.equal(Object.hasOwn(metadata, "payloadClamped"), false);
});
