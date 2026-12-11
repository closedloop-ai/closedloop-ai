export type HeldToken = {
  token: string;
  expiresAt: number;
  receivedAt: number;
};

export const REFRESH_AT_FRACTION = 0.8;

export const HELD_TOKEN_EXPIRY_MARGIN_MS = 30_000;

export function isHeldTokenUsable(
  held: Pick<HeldToken, "expiresAt">,
  now: number
): boolean {
  return (
    Number.isFinite(held.expiresAt) &&
    now < held.expiresAt - HELD_TOKEN_EXPIRY_MARGIN_MS
  );
}

export const OVERDUE_RENEWAL_SPREAD_MS = 60_000;

export function heldTokenRenewAt(
  held: Pick<HeldToken, "expiresAt" | "receivedAt">
): number | undefined {
  const lifetimeMs = held.expiresAt - held.receivedAt;
  return lifetimeMs > 0
    ? held.receivedAt + lifetimeMs * REFRESH_AT_FRACTION
    : undefined;
}

export function heldTokenRenewDelayMs(
  held: Pick<HeldToken, "expiresAt" | "receivedAt">,
  now: number,
  random: () => number
): number | undefined {
  const renewAt = heldTokenRenewAt(held);
  if (renewAt === undefined) {
    return;
  }
  if (renewAt > now) {
    return renewAt - now;
  }
  const spreadMs = Math.min(
    OVERDUE_RENEWAL_SPREAD_MS,
    held.expiresAt - HELD_TOKEN_EXPIRY_MARGIN_MS - now
  );
  return spreadMs > 0 ? Math.floor(random() * spreadMs) : 0;
}
