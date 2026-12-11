import assert from "node:assert/strict";
import { test } from "vitest";
import { serializeDbHostError } from "../src/main/database/db-host/db-host-protocol.js";
import {
  DesktopMigrationError,
  isDbAheadOfAppError,
  MigrationRefusalKind,
} from "../src/main/lifecycle/migration-refusal.js";
import { captureRebuiltBootError } from "./db-host-fake-child-support.js";

test("a DesktopMigrationError round-trips through the db-host boundary and stays classified DB-ahead", async () => {
  const serialized = serializeDbHostError(
    new DesktopMigrationError(
      MigrationRefusalKind.Downgrade,
      "refusing: local store carries migration 0099_from_the_future this build lacks"
    )
  );
  assert.equal(
    serialized.refusalKind,
    MigrationRefusalKind.Downgrade,
    "serializeDbHostError must carry the refusal kind on the wire"
  );

  const error = await captureRebuiltBootError(serialized);

  assert.ok(
    error instanceof DesktopMigrationError,
    "rebuildError must reconstruct a typed DesktopMigrationError from the wire kind"
  );
  assert.equal(
    (error as DesktopMigrationError).kind,
    MigrationRefusalKind.Downgrade
  );
  assert.equal(
    isDbAheadOfAppError(error),
    true,
    "the rebuilt error must classify as the DB-ahead condition in production"
  );
});

test("a non-migration boot error round-trips to a plain Error (never DB-ahead)", async () => {
  const serialized = serializeDbHostError(
    new Error("some unrelated boot failure")
  );
  assert.equal(
    serialized.refusalKind,
    undefined,
    "a non-refusal error must not carry a refusal kind"
  );

  const error = await captureRebuiltBootError(serialized);

  assert.ok(error instanceof Error);
  assert.ok(
    !(error instanceof DesktopMigrationError),
    "a generic boot error must not rebuild as a migration error"
  );
  assert.equal(
    isDbAheadOfAppError(error),
    false,
    "a generic failure must not surface the update-required state"
  );
});

test("an unknown/version-skewed refusalKind degrades to a plain Error", async () => {
  const error = await captureRebuiltBootError({
    message: "refusing for an unknown reason",
    name: "DesktopMigrationError",
    refusalKind: "some_future_refusal" as MigrationRefusalKind,
  });

  assert.ok(error instanceof Error);
  assert.ok(
    !(error instanceof DesktopMigrationError),
    "an unknown refusal kind must not rebuild as a typed migration error"
  );
  assert.equal(isDbAheadOfAppError(error), false);
});
