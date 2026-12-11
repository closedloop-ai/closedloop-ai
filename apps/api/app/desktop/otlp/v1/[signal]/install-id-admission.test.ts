import { describe, expect, it } from "vitest";
import { admissionKey, InstallIdAdmission } from "./install-id-admission";

const WINDOW_MS = 1000;
const ADDRESS_A = "198.51.100.1";
const ADDRESS_B = "198.51.100.2";
const ADDRESS_C = "198.51.100.3";

describe("InstallIdAdmission (ISS-14431)", () => {
  it("admits up to its cap of new ids per address, keeps admitting those, and refuses the next new one", () => {
    const admission = new InstallIdAdmission({
      maxAddresses: 10,
      maxNewIds: 2,
      windowMs: WINDOW_MS,
    });

    expect(admission.admit(ADDRESS_A, "id-1", 0)).toBe(true);
    expect(admission.admit(ADDRESS_A, "id-2", 0)).toBe(true);
    expect(admission.admit(ADDRESS_A, "id-3", 0)).toBe(false);
    expect(admission.admit(ADDRESS_A, "id-1", 1)).toBe(true);
    expect(admission.admit(ADDRESS_A, "id-3", 2)).toBe(false);
    expect(admission.admit(ADDRESS_B, "id-3", 2)).toBe(true);
  });

  it("gives an address a fresh allowance once its window ends, and not before", () => {
    const admission = new InstallIdAdmission({
      maxAddresses: 10,
      maxNewIds: 1,
      windowMs: WINDOW_MS,
    });

    expect(admission.admit(ADDRESS_A, "id-1", 0)).toBe(true);
    expect(admission.admit(ADDRESS_A, "id-2", WINDOW_MS - 1)).toBe(false);
    expect(admission.admit(ADDRESS_A, "id-2", WINDOW_MS)).toBe(true);
    expect(admission.admit(ADDRESS_A, "id-1", WINDOW_MS)).toBe(false);
  });

  it("tracks at most maxAddresses addresses, evicting the oldest first", () => {
    const admission = new InstallIdAdmission({
      maxAddresses: 2,
      maxNewIds: 1,
      windowMs: WINDOW_MS,
    });

    expect(admission.admit(ADDRESS_A, "id-1", 0)).toBe(true);
    expect(admission.admit(ADDRESS_B, "id-1", 0)).toBe(true);
    expect(admission.admit(ADDRESS_C, "id-1", 0)).toBe(true);
    // A was the oldest of three, so it was evicted and starts over; C still
    // holds its one id.
    expect(admission.admit(ADDRESS_A, "id-2", 1)).toBe(true);
    expect(admission.admit(ADDRESS_C, "id-2", 1)).toBe(false);
  });

  it("hands out one refusal notice per address per window, and a new window gets another", () => {
    const admission = new InstallIdAdmission({
      maxAddresses: 10,
      maxNewIds: 1,
      windowMs: WINDOW_MS,
    });

    expect(admission.claimRefusalNotice(ADDRESS_A)).toBe(false);
    admission.admit(ADDRESS_A, "id-1", 0);
    admission.admit(ADDRESS_A, "id-2", 1);
    expect(admission.claimRefusalNotice(ADDRESS_A)).toBe(true);
    admission.admit(ADDRESS_A, "id-3", 2);
    expect(admission.claimRefusalNotice(ADDRESS_A)).toBe(false);
    expect(admission.claimRefusalNotice(ADDRESS_B)).toBe(false);

    admission.admit(ADDRESS_A, "id-1", WINDOW_MS);
    admission.admit(ADDRESS_A, "id-2", WINDOW_MS + 1);
    expect(admission.claimRefusalNotice(ADDRESS_A)).toBe(true);
  });

  it("keeps the notice flag on the tracked entry, so an evicted address is forgotten with it", () => {
    const admission = new InstallIdAdmission({
      maxAddresses: 1,
      maxNewIds: 1,
      windowMs: WINDOW_MS,
    });

    admission.admit(ADDRESS_A, "id-1", 0);
    admission.admit(ADDRESS_A, "id-2", 0);
    admission.admit(ADDRESS_B, "id-1", 1);

    expect(admission.claimRefusalNotice(ADDRESS_A)).toBe(false);
  });

  it("keys IPv6 callers on their /64, IPv4 per address, and an IPv4-mapped address as IPv4", () => {
    const admission = new InstallIdAdmission({
      maxAddresses: 10,
      maxNewIds: 1,
      windowMs: WINDOW_MS,
    });

    expect(admission.admit("2001:db8:1:2::1", "id-1", 0)).toBe(true);
    expect(admission.admit("2001:db8:1:2:ffff::9", "id-2", 0)).toBe(false);
    expect(admission.admit("2001:db8:1:3::1", "id-2", 0)).toBe(true);
    expect(admission.admit("2001:DB8:1:2:0:0:0:5%eth0", "id-3", 0)).toBe(false);

    expect(admission.admit("198.51.100.1", "id-1", 0)).toBe(true);
    expect(admission.admit("198.51.100.2", "id-2", 0)).toBe(true);
    expect(admission.admit("::ffff:198.51.100.1", "id-9", 0)).toBe(false);
    expect(admission.admit("::ffff:c633:6402", "id-9", 0)).toBe(false);
  });

  it("derives one key per /64 and per IPv4 address", () => {
    expect(admissionKey("2001:db8:1:2::1")).toBe(
      admissionKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd")
    );
    expect(admissionKey("2001:db8:1:2::1")).not.toBe(
      admissionKey("2001:db8:1:3::1")
    );
    expect(admissionKey("::ffff:198.51.100.1")).toBe("198.51.100.1");
    expect(admissionKey("unknown")).toBe("unknown");
  });
});
