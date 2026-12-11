import { createSessionSyncIdentityAdapter } from "../../src/main/agent-sync/retained-compute-target-identity.js";
import type { CloudSocketStatus } from "../../src/main/cloud/cloud-protocol.js";
import { ComputeTargetRegistrar } from "../../src/main/cloud/compute-target-registrar.js";
import type { SignedInUserIdentity } from "../../src/main/util/user-identity.js";
import { CloudSocketState } from "../../src/shared/cloud-socket-error.js";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";

export async function adoptedFromRegistration(
  targetId: string,
  registerOrigin: string,
  apiOrigin: string,
  identity: SignedInUserIdentity
): Promise<string | null> {
  let cloudStatus: CloudSocketStatus = { state: CloudSocketState.Idle };
  const adapter = createSessionSyncIdentityAdapter({
    getIdentity: () => identity,
    getAuthStatus: () => DesktopAuthStatus.Authenticated,
    getApiOrigin: () => apiOrigin,
    getCloudStatus: () => cloudStatus,
  });
  const registrar = new ComputeTargetRegistrar({
    getAccessToken: () => Promise.resolve("token-1"),
    getApiOrigin: () => registerOrigin,
    onUnauthorized: () => undefined,
    getRegistrationBody: () => ({
      machineName: "machine-1",
      platform: "darwin",
      capabilities: {},
    }),
    onRegistered: () => undefined,
    onStatusChange: (status) => {
      cloudStatus = status;
      if (status.state === CloudSocketState.Online) {
        adapter.remember(status);
      }
    },
    logWarning: () => undefined,
    fetchImpl: () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ success: true, data: { id: targetId } }),
          {
            status: 200,
          }
        )
      ),
  });
  registrar.restart();
  await registrar.settled();
  const adopted = adapter.computeTargetId();
  registrar.stop();
  return adopted;
}
