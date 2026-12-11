import type { DesktopPopSigner } from "../main/auth/desktop-pop.js";
import { signDesktopRequestWithStoredKey } from "../main/auth/desktop-pop-sign-utils.js";
import { GatewayIdentityStore } from "../main/auth/gateway-identity.js";
import type {
  GatewaySigningKeyStore,
  GatewaySigningKeyUnavailableReason,
} from "../main/command-signing/gateway-signing-key-store.js";
import { resolveDesktopMachineName } from "../main/machine-name.js";
import type { DesktopDeviceDescriptor } from "../main/session/desktop-session-manager-types.js";
import { BUILD_APP_VERSION } from "../shared/build-info.js";

export type DaemonDeviceIdentityOptions = {
  dataDir: string;
  signingKeyStore: GatewaySigningKeyStore;
};

export class DaemonSigningKeyUnavailableError extends Error {
  readonly reason: GatewaySigningKeyUnavailableReason;

  constructor(reason: GatewaySigningKeyUnavailableReason) {
    super(`Daemon signing key unavailable: ${reason}`);
    this.name = "DaemonSigningKeyUnavailableError";
    this.reason = reason;
  }
}

export class DaemonDeviceIdentity {
  private readonly gatewayIdentity: GatewayIdentityStore;
  private readonly signingKeyStore: GatewaySigningKeyStore;

  readonly popSigner: DesktopPopSigner = (request) =>
    signDesktopRequestWithStoredKey({
      request,
      gatewayId: this.getGatewayId(),
      loadKeyPair: (gatewayId) => this.signingKeyStore.load(gatewayId),
    });

  constructor(options: DaemonDeviceIdentityOptions) {
    this.gatewayIdentity = new GatewayIdentityStore(options.dataDir);
    this.signingKeyStore = options.signingKeyStore;
  }

  getGatewayId(): string {
    return this.gatewayIdentity.currentSync();
  }

  resolveDeviceDescriptor(): DesktopDeviceDescriptor {
    const result = this.signingKeyStore.getOrCreate(this.getGatewayId());
    if (!result.ok) {
      throw new DaemonSigningKeyUnavailableError(result.reason);
    }
    return {
      gatewayId: result.keyPair.gatewayId,
      gatewayPublicKeyPem: result.keyPair.publicKeySpkiPem,
      machineName: resolveDesktopMachineName(),
      platform: process.platform,
      desktopVersion: BUILD_APP_VERSION,
    };
  }

  reload(): string {
    return this.gatewayIdentity.loadSync();
  }

  rotate(): string {
    this.signingKeyStore.delete(this.getGatewayId());
    return this.gatewayIdentity.rotateSync();
  }
}
