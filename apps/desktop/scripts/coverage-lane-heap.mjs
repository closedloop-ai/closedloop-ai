// @ts-check

export const COVERAGE_MERGE_HEAP_MB = 8192;

const MAX_OLD_SPACE_FLAG = "--max-old-space-size";

/**
 * Compose the environment for the c8-wrapped node lane, raising the heap cap
 * for its merge phase.
 *
 * Appends rather than replaces: V8 takes the LAST occurrence of a repeated
 * flag, so an inherited `--max-old-space-size` (the web phase of both coverage
 * workflows sets one, and developers set them locally) is overridden without
 * discarding the rest of NODE_OPTIONS, which may legitimately carry loaders or
 * `--enable-source-maps`.
 *
 * @param {NodeJS.ProcessEnv} env Environment to derive from; not mutated.
 * @param {number} [heapMb] Cap in MB. Injectable so the test drives a value it
 *   controls instead of asserting against the constant it is checking.
 * @returns {NodeJS.ProcessEnv}
 */
export function withCoverageMergeHeap(env, heapMb = COVERAGE_MERGE_HEAP_MB) {
  const inherited = env.NODE_OPTIONS?.trim();
  const raised = `${MAX_OLD_SPACE_FLAG}=${heapMb}`;
  return {
    ...env,
    NODE_OPTIONS: inherited ? `${inherited} ${raised}` : raised,
  };
}

/**
 * The lanes `run-coverage-lanes.mjs` runs, in order, with the environment each
 * one gets.
 *
 * Exported rather than inlined in the entrypoint for the same reason
 * `run-node-tests-outcome.mjs` exists: the entrypoint is a top-level
 * side-effecting script that runs the entire desktop suite on import, so
 * nothing in it can be asserted directly. Building the table here lets a test
 * drive the REAL lane definitions — a change that drops the node lane's raised
 * heap fails that test instead of silently restoring the OOM.
 *
 * Only the node lane is raised. The renderer lane merges through
 * @vitest/coverage-v8, which streams its report and has never approached the
 * default ceiling.
 *
 * @param {NodeJS.ProcessEnv} env Base environment, normally `process.env`.
 * @returns {{ name: string, args: string[], env: NodeJS.ProcessEnv }[]}
 */
export function buildCoverageLanes(env) {
  return [
    {
      name: "node",
      args: ["run", "test:node:coverage"],
      env: withCoverageMergeHeap(env),
    },
    { name: "renderer", args: ["run", "test:renderer:coverage"], env },
  ];
}
