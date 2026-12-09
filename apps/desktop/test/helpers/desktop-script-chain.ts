import fs from "node:fs";
import path from "node:path";

export const RUNNER_TIMEOUT_OVERRIDE = "NODE_TEST_RUNNER_TIMEOUT_MS";

const SCRIPT_REFERENCE = /\bpnpm(?:\s+run)?\s+([A-Za-z0-9:_-]+)/g;

const OVERRIDE_ASSIGNMENT = new RegExp(`\\b${RUNNER_TIMEOUT_OVERRIDE}=(\\S+)`);

function desktopScripts(): Record<string, string> {
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve("package.json"), "utf8")
  ) as { scripts?: Record<string, string> };
  return manifest.scripts ?? {};
}

export function scriptChainOverrides(entryScript: string): string[] {
  const scripts = desktopScripts();
  if (scripts[entryScript] === undefined) {
    throw new Error(
      `apps/desktop/package.json has no \`${entryScript}\` script, so this guard cannot follow the chain a lane runs`
    );
  }

  const overrides: string[] = [];
  const seen = new Set<string>();
  const queue = [entryScript];
  while (queue.length > 0) {
    const name = queue.shift();
    if (name === undefined || seen.has(name)) {
      continue;
    }
    seen.add(name);
    const body = scripts[name];
    if (body === undefined) {
      continue;
    }
    const declared = OVERRIDE_ASSIGNMENT.exec(body)?.[1];
    if (declared !== undefined) {
      overrides.push(declared);
    }
    for (const reference of body.matchAll(SCRIPT_REFERENCE)) {
      queue.push(reference[1]);
    }
  }
  return overrides;
}
