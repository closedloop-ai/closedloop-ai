import {
  type HeldToken,
  heldTokenRenewDelayMs,
  isHeldTokenUsable,
} from "@repo/realtime-contract/held-token";
import {
  type IssuedRealtimeToken,
  issuedRealtimeTokenSchema,
} from "@repo/realtime-contract/protocol";
import { clampTimerDelayMs } from "@repo/shared-platform/parse-env-ms";

export type DocSyncHeldTokenOptions = {
  now: () => number;
  random: () => number;
  fetchToken: () => Promise<unknown>;
  isConnected: () => boolean;
  onRenewalFailed: (error: unknown) => boolean;
  retryDelayMs: (attempt: number) => number;
};

export type DocSyncHeldToken = {
  hold: (issued: IssuedRealtimeToken, options: { fresh: boolean }) => void;
  take: () => { token: string; fresh: boolean } | undefined;
  discard: () => void;
  startRenewal: () => void;
  stopRenewal: () => void;
};

export function createDocSyncHeldToken(
  options: DocSyncHeldTokenOptions
): DocSyncHeldToken {
  let held: (HeldToken & { fresh: boolean }) | undefined;
  let renewTimer: ReturnType<typeof setTimeout> | undefined;
  let retryAttempt = 0;
  let generation = 0;

  const hold: DocSyncHeldToken["hold"] = (issued, { fresh }) => {
    held = {
      token: issued.token,
      expiresAt: issued.expiresAt,
      receivedAt: options.now(),
      fresh,
    };
  };

  const stopRenewal = () => {
    generation += 1;
    clearTimeout(renewTimer);
    renewTimer = undefined;
  };

  const scheduleRenew = (delayMs: number) => {
    const startedIn = generation;
    renewTimer = setTimeout(() => {
      renewTimer = undefined;
      renew(startedIn);
    }, clampTimerDelayMs(delayMs) ?? 0);
  };

  const onFailed = (error: unknown, startedIn: number) => {
    const retry = options.onRenewalFailed(error);
    if (retry && startedIn === generation) {
      scheduleRenew(options.retryDelayMs(retryAttempt));
      retryAttempt += 1;
    }
  };

  const renew = (startedIn: number) => {
    if (!options.isConnected()) {
      return;
    }
    options.fetchToken().then(
      (body: unknown) => {
        const parsed = issuedRealtimeTokenSchema.safeParse(body);
        if (!parsed.success) {
          onFailed(parsed.error, startedIn);
          return;
        }
        if (startedIn === generation) {
          hold(parsed.data, { fresh: false });
          startRenewal();
        }
      },
      (error: unknown) => onFailed(error, startedIn)
    );
  };

  const startRenewal = () => {
    stopRenewal();
    retryAttempt = 0;
    const delayMs =
      held === undefined
        ? undefined
        : heldTokenRenewDelayMs(held, options.now(), options.random);
    if (delayMs !== undefined) {
      scheduleRenew(delayMs);
    }
  };

  return {
    hold,
    take: () => {
      if (
        held === undefined ||
        !(held.fresh || isHeldTokenUsable(held, options.now()))
      ) {
        return;
      }
      const { token, fresh } = held;
      held = { ...held, fresh: false };
      return { token, fresh };
    },
    discard: () => {
      held = undefined;
    },
    startRenewal,
    stopRenewal,
  };
}
