#!/usr/bin/env node
// @ts-check

import { availableParallelism } from "node:os";
import {
  resolveTypecheckConcurrency,
  TYPECHECK_PROJECTS,
} from "./typecheck-projects.mjs";
import { runTypecheckPasses } from "./typecheck-runner.mjs";

const exitCode = await runTypecheckPasses({
  projects: TYPECHECK_PROJECTS,
  concurrency: resolveTypecheckConcurrency(
    process.env.DESKTOP_TYPECHECK_CONCURRENCY,
    availableParallelism()
  ),
});

if (exitCode !== 0) {
  process.exitCode = exitCode;
}
