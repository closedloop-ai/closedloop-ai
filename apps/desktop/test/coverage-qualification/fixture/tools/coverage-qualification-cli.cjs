"use strict";

process.stdout.write(
  `${JSON.stringify({ nodeOptions: process.env.NODE_OPTIONS ?? null })}\n`
);
process.exitCode = 3;
