/**
 * Type declarations for `stress-node-tests-lib.mjs` (ISS-5303 — tooling
 * coverage reach). The lib is plain ESM JavaScript, so this sidecar is what lets
 * the typechecked `test/` project consume it without `allowJs`. Keep the
 * signatures in step with the `@ts-check` JSDoc on the implementation.
 */

export declare function positiveIntEnv(
  name: string,
  fallback: number,
  env?: NodeJS.ProcessEnv
): number;

export declare const StressLane: {
  NodeTest: "node:test";
  Vitest: "vitest";
};

export type StressLane = (typeof StressLane)[keyof typeof StressLane];

export declare function stressLane(
  testFile: string,
  census: { vitest: string[] }
): StressLane;

export declare const DEFAULT_STRESS_FILES: string[];

export declare function stressFiles(value: string | undefined): string[];
