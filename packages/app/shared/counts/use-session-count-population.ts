"use client";

import { useAuthSnapshot } from "../auth/use-auth-snapshot";
import {
  SESSION_COUNT_DEVICE_SCOPE,
  SESSION_COUNT_POPULATION_AUTH,
  SESSION_COUNT_POPULATION_SCOPE,
  type SessionCountPopulation,
} from "./session-count-population";

export function useSessionCountPopulation(
  population: SessionCountPopulation
): SessionCountPopulation {
  const { isLoaded, userId, orgId } = useAuthSnapshot();
  const policy = SESSION_COUNT_POPULATION_AUTH[population];
  if ("counterpart" in policy) {
    const scope = SESSION_COUNT_POPULATION_SCOPE[population];
    if (isLoaded && userId && orgId) {
      return scope.device === SESSION_COUNT_DEVICE_SCOPE.AllSyncedDevices
        ? population
        : policy.counterpart;
    }
    return scope.device === SESSION_COUNT_DEVICE_SCOPE.ThisDevice
      ? population
      : policy.counterpart;
  }
  return population;
}
