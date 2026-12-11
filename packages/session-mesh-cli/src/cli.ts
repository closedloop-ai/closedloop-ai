import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import packageJson from "../package.json" with { type: "json" };
import { runMeshCli } from "./run.js";

runMeshCli(process.argv.slice(2), {
  env: process.env,
  cwd: process.cwd(),
  platform: process.platform,
  homeDir: os.homedir(),
  toolDirectory: path.dirname(realpathSync(process.argv[1] ?? ".")),
  execPath: process.execPath,
  version: packageJson.version,
}).then((result) => {
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
});
