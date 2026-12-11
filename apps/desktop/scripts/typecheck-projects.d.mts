/**
 * ISS-5375 — types for the typecheck project inventory.
 *
 * The runner and its guards are `.mjs` (they run under bare node, before any
 * build step), and the desktop tsconfigs do not enable `allowJs`, so the JSDoc
 * in the implementation is invisible to `tsc`. This declaration is what lets
 * `test/typecheck-project-coverage.test.ts` and
 * `test/run-typecheck-passes.test.ts` import the inventory with real types
 * instead of suppressing the import with `@ts-expect-error`.
 */

export type TypecheckProject = {
  readonly name: string;
  readonly project: string;
  readonly tsBuildInfoFile: string;
};

export const TYPECHECK_PROJECTS: readonly TypecheckProject[];

/**
 * Ceiling on concurrent `tsc` processes; always at least 1.
 *
 * @param raw Value of `DESKTOP_TYPECHECK_CONCURRENCY`.
 * @param availableCores Result of `os.availableParallelism()`.
 */
export function resolveTypecheckConcurrency(
  raw: string | undefined | null,
  availableCores: number
): number;
