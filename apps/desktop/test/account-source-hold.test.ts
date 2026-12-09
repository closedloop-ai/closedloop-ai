import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeAccountSourceHold,
  createAccountSourceHold,
} from "../src/main/session/account-source-hold.js";

const ACCOUNT_A = { userId: "user-a", organizationId: "org-a" };
const ACCOUNT_B = { userId: "user-b", organizationId: "org-b" };
const ACCOUNT_A_OTHER_ORG = { userId: "user-a", organizationId: "org-b" };

const SIGNED_OUT_AT = 1000;
const WRITTEN_UNDER_A = 900;
const WRITTEN_AFTER_SIGN_OUT = 1100;

type Identity = typeof ACCOUNT_A | null;

describe("account source hold", () => {
  let cwd: string;
  let identity: Identity;
  let signedOut: boolean;
  let nowMs: number;
  const log = vi.fn();

  const openHold = () =>
    createAccountSourceHold({
      cwd,
      getIdentity: () => identity,
      isSignedOut: () => signedOut,
      log,
      now: () => nowMs,
    });

  const signIn = (account: Identity, at: number) => {
    identity = account;
    signedOut = false;
    nowMs = at;
  };
  const signOut = (at: number) => {
    identity = null;
    signedOut = true;
    nowMs = at;
  };

  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "account-source-hold-"));
    identity = null;
    signedOut = false;
    nowMs = 0;
    log.mockClear();
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it("holds nothing on a machine that has never closed an account", () => {
    const hold = openHold();
    expect(hold.isHeld(WRITTEN_UNDER_A)).toBe(false);
    signIn(ACCOUNT_A, 100);
    expect(hold.isHeld(WRITTEN_UNDER_A)).toBe(false);
    expect(hold.isHeld(null)).toBe(false);
  });

  it("stops at sign-out, for every file", () => {
    signIn(ACCOUNT_A, 100);
    const hold = openHold();
    hold.sync();
    signOut(SIGNED_OUT_AT);
    expect(hold.isHeld(WRITTEN_UNDER_A)).toBe(true);
    expect(hold.isHeld(WRITTEN_AFTER_SIGN_OUT)).toBe(true);
  });

  it("does not close an account on a null identity that is not a sign-out", () => {
    signIn(ACCOUNT_A, 100);
    const hold = openHold();
    hold.sync();
    identity = null;
    nowMs = SIGNED_OUT_AT;
    expect(hold.isHeld(WRITTEN_UNDER_A)).toBe(false);
  });

  it("keeps the old account's files from the next account and gives it guest work", () => {
    signIn(ACCOUNT_A, 100);
    const hold = openHold();
    hold.sync();
    signOut(SIGNED_OUT_AT);
    hold.sync();
    signIn(ACCOUNT_B, 2000);
    expect(hold.sync()).toBe(true);
    expect(hold.isHeld(WRITTEN_UNDER_A)).toBe(true);
    expect(hold.isHeld(WRITTEN_AFTER_SIGN_OUT)).toBe(false);
  });

  it("fails closed on an unknown mtime while another account's files wait", () => {
    signIn(ACCOUNT_A, 100);
    const hold = openHold();
    hold.sync();
    signIn(ACCOUNT_B, SIGNED_OUT_AT);
    expect(hold.isHeld(null)).toBe(true);
  });

  it("releases everything when the same account returns", () => {
    signIn(ACCOUNT_A, 100);
    const hold = openHold();
    hold.sync();
    signOut(SIGNED_OUT_AT);
    hold.sync();
    signIn(ACCOUNT_A, 2000);
    expect(hold.sync()).toBe(true);
    expect(hold.isHeld(WRITTEN_UNDER_A)).toBe(false);
    expect(hold.isHeld(null)).toBe(false);
  });

  it("treats an org switch as a different account", () => {
    signIn(ACCOUNT_A, 100);
    const hold = openHold();
    hold.sync();
    signIn(ACCOUNT_A_OTHER_ORG, SIGNED_OUT_AT);
    expect(hold.isHeld(WRITTEN_UNDER_A)).toBe(true);
  });

  it("gives each file to the account signed in when it was written", () => {
    signIn(ACCOUNT_A, 100);
    const hold = openHold();
    hold.sync();
    signIn(ACCOUNT_B, 1000);
    hold.sync();
    signIn(ACCOUNT_A_OTHER_ORG, 2000);
    hold.sync();
    signIn(ACCOUNT_A, 3000);
    hold.sync();
    expect(hold.isHeld(500)).toBe(false);
    expect(hold.isHeld(1500)).toBe(true);
    expect(hold.isHeld(2500)).toBe(true);
    expect(hold.isHeld(3500)).toBe(false);
  });

  it("sees a sign-out that happened while the process was down", () => {
    signIn(ACCOUNT_A, 100);
    openHold().sync();
    signOut(SIGNED_OUT_AT);
    expect(openHold().isHeld(WRITTEN_UNDER_A)).toBe(true);
  });

  it("forgets parsed holds when the account changes", () => {
    signIn(ACCOUNT_A, 100);
    const hold = openHold();
    hold.sync();
    hold.noteParsedHold("source", "fingerprint");
    expect(hold.isParsedHold("source", "fingerprint")).toBe(true);
    expect(hold.isParsedHold("source", "changed")).toBe(false);
    signIn(ACCOUNT_B, SIGNED_OUT_AT);
    expect(hold.isParsedHold("source", "fingerprint")).toBe(false);
  });

  it("names no owner for a null identity, and the signed-in one otherwise", () => {
    signIn(ACCOUNT_A, 100);
    const hold = openHold();
    expect(hold.ownerForImport()).toEqual(ACCOUNT_A);
    identity = null;
    expect(hold.ownerForImport()).toBeNull();
  });

  it("keeps waiting across a restart", () => {
    signIn(ACCOUNT_A, 100);
    const hold = openHold();
    hold.sync();
    signIn(ACCOUNT_B, SIGNED_OUT_AT);
    hold.sync();
    expect(openHold().isHeld(WRITTEN_UNDER_A)).toBe(true);
  });

  it("gives guest work to the next account when sign-out is closed out of process", () => {
    signIn(ACCOUNT_A, 100);
    openHold().sync();
    closeAccountSourceHold({ cwd, log, now: () => SIGNED_OUT_AT });
    signIn(ACCOUNT_B, 2000);

    const hold = openHold();

    expect(hold.isHeld(WRITTEN_AFTER_SIGN_OUT)).toBe(false);
    expect(hold.isHeld(WRITTEN_UNDER_A)).toBe(true);
  });
});
