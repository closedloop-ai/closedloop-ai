import { describe, expect, it } from "vitest";
import {
  describeProfilingError,
  isProfilingRendererBuildEnabled,
  isProfilingTraceEnabled,
  PROFILING_RENDERER_BUILD_ENABLED_VALUE,
  PROFILING_TRACE_ENABLED_VALUE,
  ProfilingEnvVar,
  readMonotonicMs,
  resolveProfilingDir,
} from "../src/shared/profiling.js";

const RUN_DIR = "profile-run";

describe("resolveProfilingDir", () => {
  it("returns null when the dir is unset, blank, or whitespace", () => {
    expect(resolveProfilingDir({})).toBeNull();
    expect(resolveProfilingDir({ [ProfilingEnvVar.Dir]: "" })).toBeNull();
    expect(resolveProfilingDir({ [ProfilingEnvVar.Dir]: "  \t" })).toBeNull();
  });

  it("returns the dir untrimmed when set", () => {
    expect(resolveProfilingDir({ [ProfilingEnvVar.Dir]: ` ${RUN_DIR} ` })).toBe(
      ` ${RUN_DIR} `
    );
  });
});

describe("isProfilingTraceEnabled", () => {
  it("needs both a profiling dir and the exact trace value", () => {
    expect(
      isProfilingTraceEnabled({
        [ProfilingEnvVar.Dir]: RUN_DIR,
        [ProfilingEnvVar.Trace]: PROFILING_TRACE_ENABLED_VALUE,
      })
    ).toBe(true);
    expect(
      isProfilingTraceEnabled({
        [ProfilingEnvVar.Trace]: PROFILING_TRACE_ENABLED_VALUE,
      })
    ).toBe(false);
    expect(
      isProfilingTraceEnabled({
        [ProfilingEnvVar.Dir]: RUN_DIR,
        [ProfilingEnvVar.Trace]: "true",
      })
    ).toBe(false);
  });
});

describe("isProfilingRendererBuildEnabled", () => {
  it("reads only its own flag, with no profiling dir required", () => {
    expect(
      isProfilingRendererBuildEnabled({
        [ProfilingEnvVar.RendererBuild]: PROFILING_RENDERER_BUILD_ENABLED_VALUE,
      })
    ).toBe(true);
    expect(
      isProfilingRendererBuildEnabled({ [ProfilingEnvVar.RendererBuild]: "0" })
    ).toBe(false);
    expect(isProfilingRendererBuildEnabled({})).toBe(false);
  });
});

describe("describeProfilingError", () => {
  it("uses an Error's message and stringifies anything else", () => {
    expect(describeProfilingError(new Error("disk full"))).toBe("disk full");
    expect(describeProfilingError("plain")).toBe("plain");
    expect(describeProfilingError(7)).toBe("7");
  });
});

describe("readMonotonicMs", () => {
  it("returns a finite reading and null for a non-finite or throwing clock", () => {
    expect(readMonotonicMs({ nowMs: () => 12.5, nowEpochMs: () => 0 })).toBe(
      12.5
    );
    expect(
      readMonotonicMs({ nowMs: () => Number.NaN, nowEpochMs: () => 0 })
    ).toBeNull();
    expect(
      readMonotonicMs({
        nowMs: () => Number.POSITIVE_INFINITY,
        nowEpochMs: () => 0,
      })
    ).toBeNull();
    expect(
      readMonotonicMs({
        nowMs: () => {
          throw new Error("clock gone");
        },
        nowEpochMs: () => 0,
      })
    ).toBeNull();
  });
});
