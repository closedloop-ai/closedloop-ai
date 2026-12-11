import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { linkExclusive } from "../util/fs-link-exclusive.js";

const LOCAL_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export function sessionMeshLocalToken(userDataPath: string): string {
  const directory = path.join(userDataPath, "session-mesh");
  const file = path.join(directory, "local-token");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!existsSync(file)) {
    createTokenFile(file);
  }
  const token = readFileSync(file, "utf8").trim();
  if (!LOCAL_TOKEN_PATTERN.test(token)) {
    throw new Error("Session Mesh local credential is invalid");
  }
  return token;
}

export function matchesSessionMeshToken(
  expected: string,
  actual: unknown
): boolean {
  return (
    typeof actual === "string" &&
    Buffer.byteLength(actual) === Buffer.byteLength(expected) &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(actual))
  );
}

function createTokenFile(file: string): void {
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(temporary, randomBytes(32).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
    linkExclusive(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}
