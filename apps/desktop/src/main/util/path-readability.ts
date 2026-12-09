/**
 * @file path-readability.ts
 * @description FEA-3639: the readability verdict for a local path and the
 * classification of the fs error a probe of it threw. A leaf module with no
 * imports, so the transcript sweep on the eager boot path and the collector
 * probes share one classifier.
 */

/**
 * The readability verdict for a single root.
 *
 * ISS-8506 added the const object beside the pre-existing union so consumers
 * compare against members instead of repeating the four literals; the type is
 * unchanged, so every existing comparison keeps compiling.
 */
export const PathReadability = {
  Readable: "readable",
  Blocked: "blocked",
  Absent: "absent",
  Unknown: "unknown",
} as const;
export type PathReadability =
  (typeof PathReadability)[keyof typeof PathReadability];

/**
 * Classify an fs error thrown while probing a root's readability.
 * `EACCES`/`EPERM` (including macOS TCC denials) mean the user must grant access
 * — a real block. `ENOENT` means the harness simply isn't installed here, which
 * is not a block. Anything else stays `unknown` so a transient/odd IO error
 * never over-reports a permission block.
 */
export function classifyAccessError(error: unknown): PathReadability {
  const code = readErrorCode(error);
  if (code === "EACCES" || code === "EPERM") {
    return PathReadability.Blocked;
  }
  if (code === "ENOENT") {
    return PathReadability.Absent;
  }
  return PathReadability.Unknown;
}

/** Read a string `code` off an unknown thrown value without an unsafe cast. */
function readErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const { code } = error;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}
