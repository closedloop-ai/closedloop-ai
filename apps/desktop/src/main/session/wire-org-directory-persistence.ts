import { gatewayLog } from "../logging/gateway-logger.js";
import { getElectronApp } from "../util/electron-main-module.js";

export type WireOrgDirectoryPersistenceOptions = {
  cwd?: string;
};

export async function wireOrgDirectoryPersistence(
  options?: WireOrgDirectoryPersistenceOptions
): Promise<void> {
  const [
    { configureOrgDirectoryPersistence },
    { createOrgDirectoryPersistenceStore },
  ] = await Promise.all([
    import("./org-directory-cache.js"),
    import("./org-directory-persistence-store.js"),
  ]);
  configureOrgDirectoryPersistence(
    createOrgDirectoryPersistenceStore({
      cwd:
        options?.cwd ??
        getElectronApp("wireOrgDirectoryPersistence").getPath("userData"),
      onCorruptEntriesDropped: ({ kept, dropped }) =>
        gatewayLog.warn(
          "org-directory",
          `Dropped ${dropped} malformed persisted org-directory user(s) on rehydrate; kept ${kept}.`
        ),
    })
  );
}
