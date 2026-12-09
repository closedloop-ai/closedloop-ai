#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import { runClosedloopCli } from "../dist/main/closedloop.js";

process.exit(await runClosedloopCli(process.argv.slice(2)));
