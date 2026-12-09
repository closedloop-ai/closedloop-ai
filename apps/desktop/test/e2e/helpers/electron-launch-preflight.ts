import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { _electron } from "@playwright/test";
import {
  assertMainBundleLaunchable,
  missingEntryMessage,
} from "../../../scripts/main-bundle-launch-preflight-lib.mjs";
import { E2E_NO_REVEAL_ARG } from "../../../src/main/lifecycle/window-reveal-suppression.js";

export type ElectronLaunchOptions = NonNullable<
  Parameters<typeof _electron.launch>[0]
>;

export const DESKTOP_MAIN_BUNDLE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../dist/main/index.js"
);

export const E2E_REVEAL_WINDOW_OPT_IN_ARG = "--e2e-reveal-window";

const SWITCHES_WITH_VALUE = new Set(["-r", "--require"]);

export function preflightElectronLaunch(
  options: ElectronLaunchOptions,
  desktopMainBundle: string = DESKTOP_MAIN_BUNDLE
): ElectronLaunchOptions {
  const args = options.args ?? [];
  const entry = appEntryArg(args);
  if (entry === undefined) {
    throw new Error(
      `desktop launch preflight: no app entry in Electron args ${JSON.stringify(args)}, so Electron was not started (it would open its default app).`
    );
  }
  const entryPath = path.resolve(options.cwd ?? process.cwd(), entry);
  if (entryPath !== desktopMainBundle) {
    if (!fs.existsSync(entryPath)) {
      throw new Error(missingEntryMessage(entryPath));
    }
    return options;
  }
  assertMainBundleLaunchable(entryPath);
  if (
    args.includes(E2E_NO_REVEAL_ARG) ||
    args.includes(E2E_REVEAL_WINDOW_OPT_IN_ARG)
  ) {
    return options;
  }
  return { ...options, args: [...args, E2E_NO_REVEAL_ARG] };
}

function appEntryArg(args: readonly string[]): string | undefined {
  let skipNext = false;
  for (const arg of args) {
    if (skipNext) {
      skipNext = false;
    } else if (SWITCHES_WITH_VALUE.has(arg)) {
      skipNext = true;
    } else if (!arg.startsWith("-")) {
      return arg;
    }
  }
  return;
}
