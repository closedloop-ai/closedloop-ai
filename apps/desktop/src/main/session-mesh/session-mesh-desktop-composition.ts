import { createAccountSessionMeshController } from "./session-mesh-composition.js";
import { startSessionMeshHookInstallation } from "./session-mesh-hook-installer.js";

export function createDesktopSessionMeshController(
  options: Omit<
    Parameters<typeof createAccountSessionMeshController>[0],
    "installHooks"
  >
) {
  return createAccountSessionMeshController({
    ...options,
    installHooks: () => startSessionMeshHookInstallation(true),
  });
}
