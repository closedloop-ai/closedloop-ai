import { existsSync } from "node:fs";
import { sha256Hex } from "@repo/api/src/definition-fingerprint";
import { readVibeAuthMaterial } from "./auth-material";
import { VIBE_PROFILE_FILE, vibeProfilePath } from "./profile-layout";

export type VibeAuthClaim = {
  readonly refreshTokenHash: string;
  readonly publicKeySpki: string;
  readonly gatewayId: string;
};

export function vibeProfileAuthClaim(profileDir: string): VibeAuthClaim {
  if (existsSync(vibeProfilePath(profileDir, VIBE_PROFILE_FILE.Session))) {
    throw new Error(
      `${profileDir} is already signed in; its refresh token has rotated past the auth material, so prepare a fresh profile`
    );
  }
  const { material } = readVibeAuthMaterial(profileDir);
  return {
    refreshTokenHash: sha256Hex(material.refreshToken),
    publicKeySpki: material.publicKeySpki,
    gatewayId: material.gatewayId,
  };
}
