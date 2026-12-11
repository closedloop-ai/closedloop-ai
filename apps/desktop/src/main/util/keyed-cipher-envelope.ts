import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function sealWithKey(
  key: Buffer,
  plain: Buffer,
  associatedData?: Buffer
): Buffer {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(CIPHER, key, nonce);
  if (associatedData) {
    cipher.setAAD(associatedData);
  }
  const encrypted = cipher.update(plain);
  const final = cipher.final();
  return Buffer.concat([
    VERSION_HEADER,
    nonce,
    cipher.getAuthTag(),
    encrypted,
    final,
  ]);
}

export function openWithKey(
  key: Buffer,
  envelope: Buffer,
  associatedData?: Buffer
): Buffer {
  if (
    envelope.length < SEALED_ENVELOPE_OVERHEAD ||
    envelope[0] !== ENVELOPE_VERSION
  ) {
    throw new Error("Unrecognized encrypted envelope");
  }
  const nonce = envelope.subarray(1, 1 + NONCE_BYTES);
  const tag = envelope.subarray(1 + NONCE_BYTES, SEALED_ENVELOPE_OVERHEAD);
  const decipher = createDecipheriv(CIPHER, key, nonce);
  if (associatedData) {
    decipher.setAAD(associatedData);
  }
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(envelope.subarray(SEALED_ENVELOPE_OVERHEAD)),
    decipher.final(),
  ]);
}

const CIPHER = "aes-256-gcm";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
export const ENVELOPE_VERSION = 1;
const VERSION_HEADER = Buffer.from([ENVELOPE_VERSION]);
export const SEALED_ENVELOPE_OVERHEAD = 1 + NONCE_BYTES + TAG_BYTES;
export const ENVELOPE_KEY_BYTES = 32;
