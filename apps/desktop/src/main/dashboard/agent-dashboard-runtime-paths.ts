import path from "node:path";
import { getElectronApp } from "../util/electron-main-module.js";

function desktopUserDataPath(): string {
  return getElectronApp("agent-dashboard-runtime-paths").getPath("userData");
}

export function resolveAgentDashboardDatabasePath(
  userDataPath = desktopUserDataPath()
): string {
  return path.join(userDataPath, "agent-dashboard.sqlite");
}

export function resolveIngestStateDir(
  userDataPath = desktopUserDataPath()
): string {
  return path.join(userDataPath, "agent-dashboard-ingest");
}
