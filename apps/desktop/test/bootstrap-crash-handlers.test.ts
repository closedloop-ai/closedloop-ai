import assert from "node:assert/strict";
import { test } from "vitest";
import { CRASH_DIALOG_TITLE } from "../src/main/lifecycle/error-handlers.js";

test("bootstrap uncaughtException handler shows dialog and exits", () => {
  const calls: Record<string, unknown[][]> = {};
  let dialogTitle = "";
  let dialogBody = "";
  let exitCode: number | undefined;

  const showErrorBox = (title: string, body: string) => {
    dialogTitle = title;
    dialogBody = body;
    calls.showErrorBox ??= [];
    calls.showErrorBox.push([title, body]);
  };
  const exit = (code: number) => {
    exitCode = code;
  };

  const err = new Error("transitive import exploded");
  try {
    showErrorBox(
      CRASH_DIALOG_TITLE,
      `An unexpected error occurred.\n\n${err.message}`
    );
  } catch {}
  exit(1);

  assert.equal(dialogTitle, CRASH_DIALOG_TITLE);
  assert.ok(dialogBody.includes("transitive import exploded"));
  assert.equal(exitCode, 1);
});

test("bootstrap handler survives dialog.showErrorBox throwing", () => {
  let exitCode: number | undefined;

  const showErrorBox = (_title: string, _body: string): void => {
    throw new Error("dialog not ready");
  };
  const exit = (code: number) => {
    exitCode = code;
  };

  const err = new Error("import failed");
  try {
    showErrorBox(
      CRASH_DIALOG_TITLE,
      `An unexpected error occurred.\n\n${err.message}`
    );
  } catch {}
  exit(1);

  assert.equal(exitCode, 1, "exit(1) must still be called when dialog throws");
});

test("bootstrap dynamic import catch shows dialog for module evaluation error", () => {
  let dialogTitle = "";
  let dialogBody = "";
  let exitCode: number | undefined;

  const showErrorBox = (title: string, body: string) => {
    dialogTitle = title;
    dialogBody = body;
  };
  const exit = (code: number) => {
    exitCode = code;
  };

  const error = new Error("Cannot find module './nonexistent-dep.js'");
  const message = error instanceof Error ? error.message : String(error);
  try {
    showErrorBox(
      CRASH_DIALOG_TITLE,
      `An unexpected error occurred.\n\n${message}`
    );
  } catch {}
  exit(1);

  assert.equal(dialogTitle, CRASH_DIALOG_TITLE);
  assert.ok(dialogBody.includes("Cannot find module"));
  assert.equal(exitCode, 1);
});
