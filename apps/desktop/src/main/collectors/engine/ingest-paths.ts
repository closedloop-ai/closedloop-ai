import path from "node:path";

export function ingestOpencodeFingerprintPath(stateDir: string): string {
  return path.join(stateDir, "ingest-opencode-fingerprint.txt");
}
