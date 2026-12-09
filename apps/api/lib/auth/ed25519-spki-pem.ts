import { createPublicKey } from "node:crypto";

export function normalizeEd25519SpkiPublicKeyPem(pem: string): string | null {
  try {
    const key = createPublicKey(pem.trim());
    if (key.type !== "public" || key.asymmetricKeyType !== "ed25519") {
      return null;
    }

    const normalized = key.export({
      format: "pem",
      type: "spki",
    });

    return `${normalized}`;
  } catch {
    return null;
  }
}

export function ed25519SpkiBase64ToPem(spkiBase64: string): string {
  const key = createPublicKey({
    key: Buffer.from(spkiBase64, "base64"),
    format: "der",
    type: "spki",
  });
  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error(
      `publicKeySpki is a ${String(key.asymmetricKeyType)} key, expected ed25519`
    );
  }
  return key.export({ format: "pem", type: "spki" }).toString();
}
