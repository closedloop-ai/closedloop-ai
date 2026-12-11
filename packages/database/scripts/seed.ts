#!/usr/bin/env node

import { runSeedProgram } from "./seed/program";

runSeedProgram({ argv: process.argv.slice(2), env: process.env }).then(
  (result) => {
    process.exit(result.exitCode);
  }
);
