import assert from "node:assert/strict";
import { test } from "vitest";
import type { CloudSocketStatus } from "../src/main/cloud/cloud-protocol.js";
import { createElectronComputeTargetRegistrar } from "../src/main/cloud/electron-compute-target-registrar.js";
import type { DesktopAccountAdmission } from "../src/main/session/desktop-account-admission.js";
import { CloudSocketState } from "../src/shared/cloud-socket-error.js";

const ACCOUNT_A = { userId: "user-a", organizationId: "org-a", generation: 1 };
const ACCOUNT_B = { userId: "user-b", organizationId: "org-b", generation: 2 };

function pairedOnlyRegistrar(
  getAccountAdmission: () => DesktopAccountAdmission | null,
  onFetch: () => void = () => undefined
) {
  const statuses: CloudSocketStatus[] = [];
  const registered: string[] = [];
  let fetches = 0;
  const registrar = createElectronComputeTargetRegistrar({
    getAccessTokenIssuedBy: () => Promise.resolve(null),
    onUnauthorized: () => undefined,
    getApiOrigin: () => "https://api.test",
    getAccountAdmission,
    apiKeyStore: {
      getApiKey: () => "sk_live_paired_only",
      getApiKeyDiagnostic: () => "available",
      getApiKeyProvenance: () => "USER_CREATED",
    },
    signDesktopRequest: () => null,
    onDesktopPopUnavailable: () => undefined,
    getGatewayId: () => null,
    machineName: "machine-1",
    pluginVersion: undefined,
    desktopClientVersion: "0.17.500",
    reportAuthFailure: () => undefined,
    onRegistered: (id) => registered.push(id),
    onStatusChange: (status) => statuses.push(status),
    onConnectionLost: () => undefined,
    fetchImpl: () => {
      fetches += 1;
      onFetch();
      return Promise.resolve(
        new Response(
          JSON.stringify({ success: true, data: { id: "target-1" } }),
          { status: 200 }
        )
      );
    },
  });
  return { registrar, statuses, registered, fetches: () => fetches };
}

test("an API key alone cannot start cloud registration without an account", async () => {
  const paired = pairedOnlyRegistrar(() => ACCOUNT_A);
  paired.registrar.restart();
  await paired.registrar.settled();
  paired.registrar.stop();
  assert.equal(
    paired.fetches(),
    1,
    "positive control: the same key registers once an account is admitted"
  );

  const accountless = pairedOnlyRegistrar(() => null);
  accountless.registrar.restart();
  await accountless.registrar.settled();

  assert.equal(accountless.fetches(), 0);
  assert.deepEqual(accountless.registered, []);
  assert.equal(accountless.registrar.getStatus().state, CloudSocketState.Idle);
  accountless.registrar.stop();
});

test("a registration started for one account cannot authorize itself through a newer account", async () => {
  let current: DesktopAccountAdmission = ACCOUNT_A;
  const switched = pairedOnlyRegistrar(
    () => current,
    () => {
      current = ACCOUNT_B;
    }
  );
  switched.registrar.restart();
  await switched.registrar.settled();

  assert.equal(switched.fetches(), 1);
  assert.deepEqual(switched.registered, []);
  assert.equal(switched.registrar.getStatus().state, CloudSocketState.Idle);
  switched.registrar.stop();
});
