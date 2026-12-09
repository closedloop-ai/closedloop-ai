import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { VIBE_PROFILE_FILE, vibeProfilePath } from "./profile-layout";

export const vibeDesktopAuthMaterialSchema = z
  .object({
    refreshToken: z.string().min(32),
    publicKeySpki: z.string().min(1),
    gatewayId: z.uuid(),
  })
  .strict();
export type VibeDesktopAuthMaterial = z.infer<
  typeof vibeDesktopAuthMaterialSchema
>;

export type GeneratedAuthMaterial = {
  readonly material: VibeDesktopAuthMaterial;
  readonly privateKeyPkcs8Pem: string;
};

export const AUTH_FILE_MODE = 0o600;

export function generateVibeAuthMaterial(): GeneratedAuthMaterial {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    material: {
      refreshToken: randomBytes(32).toString("base64url"),
      publicKeySpki: publicKey
        .export({ format: "der", type: "spki" })
        .toString("base64"),
      gatewayId: randomUUID(),
    },
    privateKeyPkcs8Pem: privateKey
      .export({ format: "pem", type: "pkcs8" })
      .toString(),
  };
}

export function writeVibeAuthMaterial(
  profileDir: string,
  generated: GeneratedAuthMaterial
): { materialPath: string; signingKeyPath: string } {
  const materialPath = vibeProfilePath(
    profileDir,
    VIBE_PROFILE_FILE.AuthMaterial
  );
  const signingKeyPath = vibeProfilePath(
    profileDir,
    VIBE_PROFILE_FILE.SigningKey
  );
  writeFileSync(
    materialPath,
    `${JSON.stringify(generated.material, null, 2)}\n`,
    {
      mode: AUTH_FILE_MODE,
    }
  );
  writeFileSync(signingKeyPath, generated.privateKeyPkcs8Pem, {
    mode: AUTH_FILE_MODE,
  });
  chmodSync(materialPath, AUTH_FILE_MODE);
  chmodSync(signingKeyPath, AUTH_FILE_MODE);
  return { materialPath, signingKeyPath };
}

export function readVibeAuthMaterial(
  profileDir: string
): GeneratedAuthMaterial {
  const material = vibeDesktopAuthMaterialSchema.parse(
    JSON.parse(
      readFileSync(
        vibeProfilePath(profileDir, VIBE_PROFILE_FILE.AuthMaterial),
        "utf8"
      )
    )
  );
  const privateKeyPkcs8Pem = readFileSync(
    vibeProfilePath(profileDir, VIBE_PROFILE_FILE.SigningKey),
    "utf8"
  );
  return { material, privateKeyPkcs8Pem };
}
