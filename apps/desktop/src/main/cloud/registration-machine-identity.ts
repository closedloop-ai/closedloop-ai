import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { open } from "node:fs/promises";
import { win32 } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { SignedInUserIdentity } from "../util/user-identity.js";

const runFile = promisify(execFile);
const IOREG_UUID = /^\s*"IOPlatformUUID"\s*=\s*"([^"]+)"\s*$/gim;
const REGISTRY_GUID = /^\s*MachineGuid[\t ]+REG_SZ[\t ]+(\S+)\s*$/gim;
const UUID =
  /^([a-f0-9]{8})-([a-f0-9]{4})-([a-f0-9]{4})-([a-f0-9]{4})-([a-f0-9]{12})$/i;
const HEX_ID = /^[a-f0-9]{32}$/i;
const EMPTY_ID = /^(?:0{32}|f{32})$/i;
const MISSING_FILE = z.object({ code: z.literal("ENOENT") });
const COMMAND_OPTIONS = { timeout: 2000, maxBuffer: 32_768, windowsHide: true };
const MACHINE_ID_PATH = "/etc/machine-id";
const LEGACY_MACHINE_ID_PATH = "/var/lib/dbus/machine-id";

type Probe = {
  platform: NodeJS.Platform;
  windowsRoot?: string;
  command: (file: string, args: string[]) => Promise<string>;
  read: (path: string) => Promise<string>;
};

/** Keep the normalized identifier in process memory and expose only scoped digests. */
export function createRegistrationMachineIdentityDigest(probe: Probe) {
  let cached: ReturnType<typeof probeMachineIdentity> | undefined;
  return async (account: SignedInUserIdentity): Promise<string | undefined> => {
    cached ??= probeMachineIdentity(probe).catch(() => undefined);
    const reading = cached;
    const id = await reading;
    if (!id) {
      if (cached === reading) {
        cached = undefined;
      }
      return undefined;
    }
    return createHmac("sha256", Buffer.from(id, "hex"))
      .update(
        JSON.stringify([
          "closedloop.compute-target.machine-identity.v1",
          probe.platform,
          account.organizationId,
          account.userId,
        ])
      )
      .digest("hex");
  };
}

export const registrationMachineIdentityDigest =
  createRegistrationMachineIdentityDigest({
    platform: process.platform,
    windowsRoot: process.env.SystemRoot,
    command: async (file, args) =>
      (await runFile(file, args, COMMAND_OPTIONS)).stdout,
    read: readMachineIdFile,
  });

async function probeMachineIdentity(probe: Probe): Promise<string | undefined> {
  switch (probe.platform) {
    case "darwin":
      return parseSingleUuid(
        await probe.command("/usr/sbin/ioreg", [
          "-rd1",
          "-c",
          "IOPlatformExpertDevice",
        ]),
        IOREG_UUID
      );
    case "win32":
      return parseSingleUuid(
        await probe.command(
          win32.join(probe.windowsRoot ?? "C:\\Windows", "System32", "reg.exe"),
          [
            "query",
            "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
            "/v",
            "MachineGuid",
            "/reg:64",
          ]
        ),
        REGISTRY_GUID
      );
    case "linux":
      return normalizeId(
        await probe.read(MACHINE_ID_PATH).catch((error: unknown) => {
          if (MISSING_FILE.safeParse(error).success) {
            return probe.read(LEGACY_MACHINE_ID_PATH);
          }
          throw error;
        })
      );
    default:
      return undefined;
  }
}

function parseSingleUuid(output: string, pattern: RegExp): string | undefined {
  const matches = [...output.matchAll(pattern)];
  const value = matches[0]?.[1];
  return matches.length === 1 && value && UUID.test(value)
    ? normalizeId(value.replaceAll("-", ""))
    : undefined;
}

function normalizeId(value: string): string | undefined {
  const normalized = value.trim().toLowerCase();
  return HEX_ID.test(normalized) && !EMPTY_ID.test(normalized)
    ? normalized
    : undefined;
}

async function readMachineIdFile(path: string): Promise<string> {
  const file = await open(path);
  try {
    const buffer = Buffer.alloc(128);
    const { bytesRead } = await file.read(buffer);
    return bytesRead < buffer.length
      ? buffer.toString("utf8", 0, bytesRead)
      : "";
  } finally {
    await file.close();
  }
}
