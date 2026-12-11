import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, test } from "vitest";
import {
  getPackagingStageAppDir,
  getPackagingStageRoot,
} from "../scripts/packaging-stage-path.mjs";

const STAGE_ROOT_NAME = "closedloop-desktop-packaging-stage";
const UNSAFE_STAGE_ID_MESSAGE = /Unsafe packaging stage ID/;

const RUN_ID = "17539182246";

const ORIGINAL_GITHUB_RUN_ID = process.env.GITHUB_RUN_ID;

const UNSAFE_STAGE_IDS: readonly { label: string; value: string }[] = [
  { label: "the empty string", value: "" },
  { label: "a bare parent-directory segment", value: ".." },
  { label: "a traversal behind a plausible run id", value: `${RUN_ID}/../..` },
  { label: "a POSIX path separator", value: `${RUN_ID}/app` },
  { label: "a Windows path separator", value: String.raw`${RUN_ID}\app` },
  { label: "a space", value: `${RUN_ID} 2` },
  { label: "an absolute path", value: "/tmp" },
];

function setRunId(value: string | undefined): void {
  if (value === undefined) {
    Reflect.deleteProperty(process.env, "GITHUB_RUN_ID");
    return;
  }
  process.env.GITHUB_RUN_ID = value;
}

afterEach(() => {
  setRunId(ORIGINAL_GITHUB_RUN_ID);
});

describe("ISS-5303: the packaging stage root", () => {
  test("falls back to the `local` segment when GITHUB_RUN_ID is unset", () => {
    setRunId(undefined);

    assert.equal(
      getPackagingStageRoot(),
      join(tmpdir(), STAGE_ROOT_NAME, "local")
    );
  });

  test("uses the GitHub Actions run id as the leaf segment", () => {
    setRunId(RUN_ID);

    assert.equal(
      getPackagingStageRoot(),
      join(tmpdir(), STAGE_ROOT_NAME, RUN_ID)
    );
  });

  test("accepts underscores and hyphens, so the guard is not a blanket reject", () => {
    setRunId("local_dry-run2");

    assert.equal(
      getPackagingStageRoot(),
      join(tmpdir(), STAGE_ROOT_NAME, "local_dry-run2")
    );
  });

  test("the app dir is the stage root plus exactly one `app` segment", () => {
    setRunId(RUN_ID);

    assert.equal(
      getPackagingStageAppDir(),
      join(tmpdir(), STAGE_ROOT_NAME, RUN_ID, "app")
    );
    assert.equal(
      getPackagingStageAppDir(),
      join(getPackagingStageRoot(), "app")
    );
  });
});

describe("ISS-5303: the stage id guards a recursive-delete root", () => {
  for (const { label, value } of UNSAFE_STAGE_IDS) {
    test(`rejects ${label}`, () => {
      setRunId(value);

      assert.throws(() => getPackagingStageRoot(), UNSAFE_STAGE_ID_MESSAGE);
    });
  }

  test("names the offending value in the error", () => {
    setRunId(`${RUN_ID}/../..`);

    assert.throws(() => getPackagingStageRoot(), {
      message: `Unsafe packaging stage ID "${RUN_ID}/../..". Expected a single alphanumeric, underscore, or hyphen path segment.`,
    });
  });

  test("refuses through the app dir too, not only the root", () => {
    setRunId("..");

    assert.throws(() => getPackagingStageAppDir(), UNSAFE_STAGE_ID_MESSAGE);
  });
});
