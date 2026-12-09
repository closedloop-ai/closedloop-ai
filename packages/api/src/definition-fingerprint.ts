import type { AgentComponentKind } from "./types/agent-component";

export const NORMALIZER_CONTRACT_VERSION = 1;

const FINGERPRINT_DOMAIN = "closedloop.definition-fingerprint";

function frameField(text: string): string {
  return `${text.length}:${text}`;
}

const CRLF_OR_CR_RE = /\r\n?/g;

export function normalizeDefinitionField(text: string): string {
  return text.normalize("NFC").replace(CRLF_OR_CR_RE, "\n");
}

export type DefinitionFingerprintInput = {
  frontmatter?: string;
  body: string;
  kind: AgentComponentKind;
};

export type DefinitionFingerprint = {
  definitionHash: string;
  normalizerContractVersion: number;
};

function buildFingerprintPreImage(input: DefinitionFingerprintInput): string {
  const frontmatter = normalizeDefinitionField(input.frontmatter ?? "");
  const body = normalizeDefinitionField(input.body);
  return [
    FINGERPRINT_DOMAIN,
    frameField(String(NORMALIZER_CONTRACT_VERSION)),
    frameField(input.kind),
    frameField(frontmatter),
    frameField(body),
  ].join("");
}

export function computeDefinitionHash(
  input: DefinitionFingerprintInput
): DefinitionFingerprint {
  return {
    definitionHash: sha256Hex(buildFingerprintPreImage(input)),
    normalizerContractVersion: NORMALIZER_CONTRACT_VERSION,
  };
}

const WHITESPACE_RE = /\s+/;

// biome-ignore-start lint/suspicious/noBitwiseOperators: FIPS 180-4 SHA-256 requires bitwise ops; frozen hash contract.

function u32words(hex: string): Uint32Array {
  const words = hex.trim().split(WHITESPACE_RE);
  const out = new Uint32Array(words.length);
  for (let i = 0; i < words.length; i++) {
    out[i] = Number.parseInt(words[i], 16) >>> 0;
  }
  return out;
}

const K = u32words(`
  428a2f98 71374491 b5c0fbcf e9b5dba5 3956c25b 59f111f1 923f82a4 ab1c5ed5
  d807aa98 12835b01 243185be 550c7dc3 72be5d74 80deb1fe 9bdc06a7 c19bf174
  e49b69c1 efbe4786 0fc19dc6 240ca1cc 2de92c6f 4a7484aa 5cb0a9dc 76f988da
  983e5152 a831c66d b00327c8 bf597fc7 c6e00bf3 d5a79147 06ca6351 14292967
  27b70a85 2e1b2138 4d2c6dfc 53380d13 650a7354 766a0abb 81c2c92e 92722c85
  a2bfe8a1 a81a664b c24b8b70 c76c51a3 d192e819 d6990624 f40e3585 106aa070
  19a4c116 1e376c08 2748774c 34b0bcb5 391c0cb3 4ed8aa4a 5b9cca4f 682e6ff3
  748f82ee 78a5636f 84c87814 8cc70208 90befffa a4506ceb bef9a3f7 c67178f2
`);

const H0 = u32words(`
  6a09e667 bb67ae85 3c6ef372 a54ff53a 510e527f 9b05688c 1f83d9ab 5be0cd19
`);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Hex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const bitLen = bytes.length * 8;

  const paddedLen = (((bytes.length + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const hi = Math.floor(bitLen / 4_294_967_296);
  const lo = bitLen >>> 0;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, hi);
  dv.setUint32(paddedLen - 4, lo);

  const h = H0.slice();

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getUint32(offset + i * 4);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];

    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  let hex = "";
  for (let i = 0; i < 8; i++) {
    hex += h[i].toString(16).padStart(8, "0");
  }
  return hex;
}
// biome-ignore-end lint/suspicious/noBitwiseOperators: end SHA-256 implementation block.
