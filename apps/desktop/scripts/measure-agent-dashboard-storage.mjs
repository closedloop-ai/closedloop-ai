#!/usr/bin/env node
// @ts-check

import path from "node:path";
import {
  AGENT_DASHBOARD_STORAGE_DIRNAME,
  AGENT_DASHBOARD_STORAGE_MODE,
  measureExistingDirectory,
  parseUserDataArg,
} from "./measure-agent-dashboard-storage-lib.mjs";
import { defaultSourceUserDataDir } from "./perf-prepare-dataset.mjs";

const userDataPath =
  parseUserDataArg(process.argv) ?? defaultSourceUserDataDir();
const target = {
  mode: AGENT_DASHBOARD_STORAGE_MODE,
  path: path.join(userDataPath, AGENT_DASHBOARD_STORAGE_DIRNAME),
};

console.log(
  JSON.stringify(
    { userDataPath, measurements: [measureExistingDirectory(target)] },
    null,
    2
  )
);
