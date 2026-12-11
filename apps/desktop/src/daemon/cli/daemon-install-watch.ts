import fs from "node:fs";
import path from "node:path";
import type { DaemonRestartWatch } from "../daemon-main.js";

const INSTALL_CHECK_INTERVAL_MS = 30_000;

export function watchHomebrewInstall(input: {
  homebrewPrefix: string;
  nodePath: string;
  intervalMs?: number;
  resolveInstall?: (link: string) => string;
  nodeExists?: (nodePath: string) => boolean;
}): DaemonRestartWatch {
  const link = path.join(input.homebrewPrefix, "opt", "closedloop");
  const resolveInstall = input.resolveInstall ?? fs.realpathSync;
  const nodeExists = input.nodeExists ?? fs.existsSync;
  const readInstall = (): string | null => {
    try {
      return resolveInstall(link);
    } catch {
      return null;
    }
  };
  return (requestRestart) => {
    const installed = readInstall();
    const timer = setInterval(() => {
      const current = readInstall();
      const moved =
        installed !== null && current !== null && current !== installed;
      if (moved || !nodeExists(input.nodePath)) {
        clearInterval(timer);
        requestRestart();
      }
    }, input.intervalMs ?? INSTALL_CHECK_INTERVAL_MS);
    timer.unref();
    return () => clearInterval(timer);
  };
}
