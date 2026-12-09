/**
 * Type declarations for `assert-design-system-boundary-lib.mjs` (ISS-7240 — the
 * design-system boundary gate's decision half). The lib is plain ESM
 * JavaScript, so this sidecar is what lets the typechecked `test/` project
 * consume it without `allowJs`. Keep the signatures in step with the
 * `@ts-check` JSDoc on the implementation.
 */

export const MODULE_FLOOR: number;

export const REQUIRED_TRANSPILER: string;

export type TranspilerAvailability = {
  name: string;
  version: string;
  available: boolean;
  currentVersion?: string;
};

export type BoundaryVerdict = {
  ok: boolean;
  reason?: string;
};

export type BoundaryViolation = {
  rule: { name: string; severity?: string };
  from: string;
  to: string;
  via?: readonly { name: string }[];
};

export function checkTypeScriptVisible(
  transpilers: readonly TranspilerAvailability[]
): BoundaryVerdict;

export function formatViolations(
  violations: readonly BoundaryViolation[]
): string;

export function tallyViolations(violations: readonly BoundaryViolation[]): {
  blocking: number;
  nonBlocking: number;
};

export function checkModuleFloor(
  totalCruised: number,
  floor?: number
): BoundaryVerdict;
