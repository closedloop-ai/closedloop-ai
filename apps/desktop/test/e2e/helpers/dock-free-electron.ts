import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

export const ELECTRON_OVERRIDE_DIST_PATH_ENV = "ELECTRON_OVERRIDE_DIST_PATH";

const BUNDLE_NAME = "Electron.app";
const UI_ELEMENT_KEY = "<key>LSUIElement</key>";
const PLIST_DICT_END = "</dict>";

export type DockFreeElectronContext = {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  stockBundle: () => string;
  tempRoot: string;
};

export function installDockFreeElectron(
  context: DockFreeElectronContext
): (() => void) | undefined {
  const previousOverride = context.env[ELECTRON_OVERRIDE_DIST_PATH_ENV];
  if (
    context.platform !== "darwin" ||
    context.env.PWDEBUG ||
    previousOverride
  ) {
    return undefined;
  }
  removeStaleClones(context.tempRoot);
  const distDir = fs.mkdtempSync(path.join(context.tempRoot, CLONE_DIR_PREFIX));
  const remove = () => fs.rmSync(distDir, { recursive: true, force: true });
  const bundle = path.join(distDir, BUNDLE_NAME);
  try {
    fs.cpSync(context.stockBundle(), bundle, {
      recursive: true,
      verbatimSymlinks: true,
      mode: fs.constants.COPYFILE_FICLONE,
    });
    markUiElement(path.join(bundle, "Contents", "Info.plist"));
  } catch (error) {
    remove();
    throw error;
  }
  context.env[ELECTRON_OVERRIDE_DIST_PATH_ENV] = distDir;
  return () => {
    remove();
    if (previousOverride === undefined) {
      Reflect.deleteProperty(context.env, ELECTRON_OVERRIDE_DIST_PATH_ENV);
    } else {
      context.env[ELECTRON_OVERRIDE_DIST_PATH_ENV] = previousOverride;
    }
  };
}

export default function dockFreeElectronGlobalSetup():
  | (() => void)
  | undefined {
  return installDockFreeElectron(processDockFreeElectronContext());
}

export function processDockFreeElectronContext(): DockFreeElectronContext {
  return {
    platform: process.platform,
    env: process.env,
    stockBundle: stockElectronBundle,
    tempRoot: os.tmpdir(),
  };
}

export function bundleOfExecutable(executable: string): string {
  return path.resolve(executable, "../../..");
}

function stockElectronBundle(): string {
  return bundleOfExecutable(
    z.string().parse(createRequire(import.meta.url)("electron"))
  );
}

function markUiElement(plistPath: string): void {
  const plist = fs.readFileSync(plistPath, "utf8");
  const dictEnd = plist.lastIndexOf(PLIST_DICT_END);
  if (dictEnd < 0 || plist.includes(UI_ELEMENT_KEY)) {
    throw new Error(
      `${plistPath} is not an XML Info.plist without ${UI_ELEMENT_KEY}; the Dock-free Electron clone cannot set it`
    );
  }
  fs.writeFileSync(
    plistPath,
    `${plist.slice(0, dictEnd)}\t${UI_ELEMENT_KEY}\n\t<true/>\n${plist.slice(dictEnd)}`
  );
}

const CLONE_DIR_PREFIX = "desktop-e2e-electron-";
const STALE_CLONE_AGE_MS = 60 * 60 * 1000;

function removeStaleClones(tempRoot: string): void {
  const cutoff = Date.now() - STALE_CLONE_AGE_MS;
  const clones = fs
    .readdirSync(tempRoot)
    .filter((name) => name.startsWith(CLONE_DIR_PREFIX))
    .map((name) => path.join(tempRoot, name));
  for (const clone of clones) {
    const mtimeMs = fs.statSync(clone, { throwIfNoEntry: false })?.mtimeMs;
    if (mtimeMs !== undefined && mtimeMs < cutoff) {
      fs.rmSync(clone, { recursive: true, force: true });
    }
  }
}
