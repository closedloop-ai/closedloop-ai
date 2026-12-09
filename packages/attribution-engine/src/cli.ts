#!/usr/bin/env node

import { command } from "./cli-commands.ts";

try {
  process.exitCode = await command(process.argv.slice(2), {
    write: (message) => process.stdout.write(`${message}\n`),
    error: (message) => process.stderr.write(`${message}\n`),
  });
} catch (cause) {
  const message =
    cause instanceof Error ? cause.message : "Unknown engine error";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
