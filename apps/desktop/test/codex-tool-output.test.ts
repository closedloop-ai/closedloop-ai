import { describe, expect, it } from "vitest";
import { codexToolOutputSucceeded } from "../src/shared/codex-tool-output.js";

describe("codexToolOutputSucceeded", () => {
  it("returns null for a non-string output", () => {
    expect(codexToolOutputSucceeded(undefined)).toBeNull();
    expect(codexToolOutputSucceeded({ metadata: { exit_code: 0 } })).toBeNull();
  });

  it("reads the exec header's exit code", () => {
    expect(
      codexToolOutputSucceeded(
        "Process exited with code 0\nWall time: 1s\nOutput:\nok"
      )
    ).toBe(true);
    expect(
      codexToolOutputSucceeded("Process exited with code 2\nOutput:\nfail")
    ).toBe(false);
    expect(
      codexToolOutputSucceeded("Process exited with code -1\nOutput:\n")
    ).toBe(false);
  });

  it("ignores an exit-code line that appears only in the output body", () => {
    expect(
      codexToolOutputSucceeded(
        "Wall time: 1s\nOutput:\nProcess exited with code 0"
      )
    ).toBeNull();
  });

  it("reads metadata.exit_code from a JSON-encoded output", () => {
    expect(
      codexToolOutputSucceeded(
        JSON.stringify({ output: "done", metadata: { exit_code: 0 } })
      )
    ).toBe(true);
    expect(
      codexToolOutputSucceeded(JSON.stringify({ metadata: { exit_code: 1 } }))
    ).toBe(false);
  });

  it("returns null for truncated JSON, a JSON body without an integer exit code, and plain text", () => {
    expect(codexToolOutputSucceeded('{"metadata":{"exit_code":0')).toBeNull();
    expect(
      codexToolOutputSucceeded(JSON.stringify({ metadata: { exit_code: 0.5 } }))
    ).toBeNull();
    expect(
      codexToolOutputSucceeded(JSON.stringify({ output: "x" }))
    ).toBeNull();
    expect(codexToolOutputSucceeded("still running")).toBeNull();
  });
});
