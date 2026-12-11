import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HELD_TOKEN_EXPIRY_MARGIN_MS,
  heldTokenRenewAt,
  heldTokenRenewDelayMs,
  isHeldTokenUsable,
  OVERDUE_RENEWAL_SPREAD_MS,
  REFRESH_AT_FRACTION,
} from "../held-token";

const NOW = 1_000_000_000;
const LIFETIME_MS = 600_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("isHeldTokenUsable", () => {
  it("is usable until the expiry margin and unusable from it", () => {
    const expiresAt = Date.now() + HELD_TOKEN_EXPIRY_MARGIN_MS;

    expect(isHeldTokenUsable({ expiresAt: expiresAt + 1 }, Date.now())).toBe(
      true
    );
    expect(isHeldTokenUsable({ expiresAt }, Date.now())).toBe(false);
  });

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ])("is unusable for an expiry of %s", (_label, expiresAt) => {
    expect(isHeldTokenUsable({ expiresAt }, Date.now())).toBe(false);
  });
});

describe("heldTokenRenewAt", () => {
  it("is exactly 80% of the lifetime after receipt", () => {
    const receivedAt = Date.now();

    expect(REFRESH_AT_FRACTION).toBe(0.8);
    expect(
      heldTokenRenewAt({ receivedAt, expiresAt: receivedAt + LIFETIME_MS })
    ).toBe(receivedAt + 480_000);
  });

  it.each([
    ["zero", NOW],
    ["negative", NOW - 1],
    ["NaN", Number.NaN],
  ])("is undefined for a %s lifetime", (_label, expiresAt) => {
    expect(heldTokenRenewAt({ receivedAt: Date.now(), expiresAt })).toBe(
      undefined
    );
  });
});

describe("heldTokenRenewDelayMs", () => {
  const held = { receivedAt: NOW, expiresAt: NOW + LIFETIME_MS };
  const renewAt = NOW + 480_000;

  it("waits exactly until the renewal time when it is still ahead, whatever random says", () => {
    expect(heldTokenRenewDelayMs(held, renewAt - 5000, () => 0.99)).toBe(5000);
  });

  it("spreads an overdue renewal over at most OVERDUE_RENEWAL_SPREAD_MS", () => {
    const now = renewAt + 1000;

    expect(heldTokenRenewDelayMs(held, now, () => 0)).toBe(0);
    expect(heldTokenRenewDelayMs(held, now, () => 0.5)).toBe(
      OVERDUE_RENEWAL_SPREAD_MS / 2
    );
  });

  it("spreads an overdue renewal only over what is left before the expiry margin", () => {
    const now = held.expiresAt - HELD_TOKEN_EXPIRY_MARGIN_MS - 10_000;

    expect(heldTokenRenewDelayMs(held, now, () => 0.5)).toBe(5000);
  });

  it("renews at once when the token is already inside the expiry margin", () => {
    const now = held.expiresAt - HELD_TOKEN_EXPIRY_MARGIN_MS + 1;

    expect(heldTokenRenewDelayMs(held, now, () => 0.5)).toBe(0);
  });

  it("is undefined for a lifetime that is not positive", () => {
    expect(
      heldTokenRenewDelayMs({ receivedAt: NOW, expiresAt: NOW }, NOW, () => 0)
    ).toBe(undefined);
  });
});
