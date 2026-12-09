#!/usr/bin/env node
// @ts-check

import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { prerequisiteProblem } from "./assert-test-prereqs-lib.mjs";

const desktopDir =
  process.argv[2] ??
  dirname(fileURLToPath(new URL("../package.json", import.meta.url)));

const problem = prerequisiteProblem(desktopDir);
if (problem !== undefined) {
  console.error(problem);
  process.exitCode = 1;
}
