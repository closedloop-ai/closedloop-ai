"use client";

import type { AuthTokenOptions } from "../auth/auth-adapter";

type GetToken = (options?: AuthTokenOptions) => Promise<string | null>;

type CompletedRefresh = {
  rejected: string;
  fresh: string;
};

const inFlightRefreshes = new WeakMap<GetToken, Promise<string | null>>();
const completedRefreshes = new WeakMap<GetToken, CompletedRefresh>();

export function refreshAuthToken(
  getToken: GetToken,
  rejectedToken: string | null
): Promise<string | null> {
  const completed = completedRefreshes.get(getToken);
  if (rejectedToken !== null && completed?.rejected === rejectedToken) {
    return Promise.resolve(completed.fresh);
  }

  const inFlight = inFlightRefreshes.get(getToken);
  if (inFlight) {
    return inFlight;
  }

  const refresh = getToken({ forceRefresh: true })
    .catch(() => null)
    .then((fresh) => {
      if (rejectedToken !== null && fresh !== null && fresh !== rejectedToken) {
        completedRefreshes.set(getToken, { rejected: rejectedToken, fresh });
      }
      return fresh;
    })
    .finally(() => {
      inFlightRefreshes.delete(getToken);
    });
  inFlightRefreshes.set(getToken, refresh);
  return refresh;
}
