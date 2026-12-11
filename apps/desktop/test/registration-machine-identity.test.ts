import { describe, expect, it, vi } from "vitest";
import { createRegistrationMachineIdentityDigest } from "../src/main/cloud/registration-machine-identity.js";

const UUID = "EBEF1D1B-E375-4CD4-B794-C65BB1D98AD1";
const MACHINE_ID = "ebef1d1be3754cd4b794c65bb1d98ad1";
const DIGEST = /^[a-f0-9]{64}$/;
const ACCOUNT = { organizationId: "org-1", userId: "user-1" };

describe("registration machine identity", () => {
  it("uses an exact macOS property, scoped to the account, and caches one successful probe", async () => {
    const command = vi.fn(async () => `  "IOPlatformUUID" = "${UUID}"`);
    const read = vi.fn(async () => "");
    const digest = createRegistrationMachineIdentityDigest({
      platform: "darwin",
      command,
      read,
    });
    const first = await digest(ACCOUNT);
    expect(first).toMatch(DIGEST);
    expect(first).not.toContain(MACHINE_ID);
    expect(await digest(ACCOUNT)).toBe(first);
    expect(await digest({ ...ACCOUNT, userId: "user-2" })).not.toBe(first);
    expect(await digest({ ...ACCOUNT, organizationId: "org-2" })).not.toBe(
      first
    );
    expect(command).toHaveBeenCalledExactlyOnceWith("/usr/sbin/ioreg", [
      "-rd1",
      "-c",
      "IOPlatformExpertDevice",
    ]);
    expect(read).not.toHaveBeenCalled();
  });

  it("reads the Windows 64-bit MachineGuid and rejects malformed output", async () => {
    const command = vi
      .fn()
      .mockResolvedValueOnce("MachineGuid REG_SZ unavailable")
      .mockResolvedValueOnce(`    MachineGuid    REG_SZ    ${UUID}`);
    const digest = createRegistrationMachineIdentityDigest({
      platform: "win32",
      command,
      read: vi.fn(),
      windowsRoot: "C:\\Windows",
    });
    expect(await digest(ACCOUNT)).toBeUndefined();
    expect(await digest(ACCOUNT)).toMatch(DIGEST);
    expect(command).toHaveBeenNthCalledWith(
      2,
      "C:\\Windows\\System32\\reg.exe",
      [
        "query",
        "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
        "/v",
        "MachineGuid",
        "/reg:64",
      ]
    );
  });

  it("uses the Linux fallback only when the primary file is missing", async () => {
    const failure = Object.assign(new Error("denied"), { code: "EACCES" });
    const missing = Object.assign(new Error("missing"), { code: "ENOENT" });
    const read = vi
      .fn()
      .mockRejectedValueOnce(failure)
      .mockRejectedValueOnce(missing)
      .mockResolvedValueOnce(MACHINE_ID);
    const digest = createRegistrationMachineIdentityDigest({
      platform: "linux",
      command: vi.fn(),
      read,
    });
    expect(await digest(ACCOUNT)).toBeUndefined();
    expect(read).toHaveBeenCalledExactlyOnceWith("/etc/machine-id");
    expect(await digest(ACCOUNT)).toMatch(DIGEST);
    expect(read).toHaveBeenNthCalledWith(3, "/var/lib/dbus/machine-id");
  });

  it.each(["", "uninitialized", "0".repeat(32), "f".repeat(32)])(
    "omits an unusable Linux machine ID",
    async (value) => {
      const read = vi.fn(async () => value);
      const digest = createRegistrationMachineIdentityDigest({
        platform: "linux",
        command: vi.fn(),
        read,
      });
      expect(await digest(ACCOUNT)).toBeUndefined();
      expect(read).toHaveBeenCalledExactlyOnceWith("/etc/machine-id");
    }
  );
});
