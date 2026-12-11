import { heldTokenRenewDelayMs } from "@repo/realtime-contract/held-token";
import type {
  IssuedRealtimeToken,
  RefreshAck,
} from "@repo/realtime-contract/protocol";
import { clampTimerDelayMs } from "./backoff";

export type TokenLifetime = {
  expiresAt: number;
  receivedAt: number;
};

export type TokenRefresherOptions = {
  getToken: () => Promise<IssuedRealtimeToken>;
  now: () => number;
  random: () => number;
  sendRefresh: (token: string, onAck: (ack: RefreshAck) => void) => void;
  onRenewed: (renewed: {
    issued: IssuedRealtimeToken;
    receivedAt: number;
  }) => void;
};

export type TokenRefresher = {
  start: (lifetime: TokenLifetime) => void;
  stop: () => void;
};

export function createTokenRefresher(
  options: TokenRefresherOptions
): TokenRefresher {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;

  const clear = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const refresh = (startedIn: number) => {
    options.getToken().then(
      (issued) => {
        if (startedIn !== generation) {
          return;
        }
        const receivedAt = options.now();
        options.sendRefresh(issued.token, (ack) => {
          if (startedIn === generation && ack.ok) {
            options.onRenewed({
              issued: { ...issued, expiresAt: ack.expiresAt },
              receivedAt,
            });
            schedule({ expiresAt: ack.expiresAt, receivedAt });
          }
        });
      },
      () => undefined
    );
  };

  const schedule = (lifetime: TokenLifetime) => {
    clear();
    const delayMs = heldTokenRenewDelayMs(
      lifetime,
      options.now(),
      options.random
    );
    if (delayMs === undefined) {
      return;
    }
    const startedIn = generation;
    timer = setTimeout(() => {
      timer = undefined;
      refresh(startedIn);
    }, clampTimerDelayMs(delayMs));
  };

  return {
    start(lifetime) {
      generation += 1;
      schedule(lifetime);
    },
    stop() {
      generation += 1;
      clear();
    },
  };
}
