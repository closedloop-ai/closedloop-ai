export const MIN_SECRET_LENGTH = 32;
export const MIN_UNIQUE_SECRET_CHARS = 8;

export function getRunnerSecret(envVar: string): Uint8Array {
  const secret = process.env[envVar];
  if (!secret) {
    throw new Error(`${envVar} is not configured`);
  }
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `${envVar} must be at least ${MIN_SECRET_LENGTH} characters`
    );
  }
  if (new Set(secret).size < MIN_UNIQUE_SECRET_CHARS) {
    throw new Error(`${envVar} is too weak (not enough character diversity)`);
  }
  return new TextEncoder().encode(secret);
}
