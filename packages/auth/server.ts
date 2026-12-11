// biome-ignore-all lint/performance/noBarrelFile: intentional re-export for package API
import "server-only";
import {
  auth as clerkAuth,
  currentUser as clerkCurrentUser,
} from "@clerk/nextjs/server";
import { isLocalTrustedAuthActive } from "./auth-mode";
import {
  buildLocalTrustedAuth,
  buildLocalTrustedUser,
} from "./local-trusted-session";

export * from "@clerk/nextjs/server";

const wrappedAuth = (...args: Parameters<typeof clerkAuth>) => {
  if (isLocalTrustedAuthActive()) {
    return Promise.resolve(buildLocalTrustedAuth());
  }
  return clerkAuth(...args);
};

export const auth: typeof clerkAuth = Object.assign(wrappedAuth, clerkAuth);

export const currentUser: typeof clerkCurrentUser = (...args) => {
  if (isLocalTrustedAuthActive()) {
    return Promise.resolve(buildLocalTrustedUser());
  }
  return clerkCurrentUser(...args);
};
