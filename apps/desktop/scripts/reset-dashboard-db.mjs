#!/usr/bin/env node
import { existsSync } from "node:fs";
import net from "node:net";
import { dashboardDbPath, removeAll } from "./reset-dashboard-db-lib.mjs";

async function appIsRunning(port = 4820) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: "127.0.0.1", timeout: 200 }, () => {
      sock.end();
      resolve(true);
    });
    sock.on("error", () => resolve(false));
    sock.on("timeout", () => {
      sock.destroy();
      resolve(false);
    });
  });
}

async function main() {
  const dbPath = dashboardDbPath();

  if (await appIsRunning()) {
    console.error(
      "[reset-dashboard-db] Closedloop is running on 127.0.0.1:4820 — quit the\n" +
        "app first (Cmd-Q the tray icon) so the DB is unlocked."
    );
    process.exit(1);
  }

  if (!existsSync(dbPath)) {
    console.log(`[reset-dashboard-db] No DB at ${dbPath} — nothing to do.`);
    return;
  }

  removeAll(dbPath);
  console.log(
    "[reset-dashboard-db] Full DB wiped. Next launch starts at FTUE state and\n" +
      "re-imports history from your on-disk agent-CLI transcripts."
  );
}

main().catch((err) => {
  console.error("[reset-dashboard-db] failed:", err);
  process.exit(1);
});
