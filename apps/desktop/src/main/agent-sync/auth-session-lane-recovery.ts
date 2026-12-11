import {
  type SignedInUserIdentity,
  sameUserIdentity,
} from "../util/user-identity.js";

export type AuthSessionLaneKicks = {
  noteLaneRecoverySignal: () => void;
  noteCredentialsRefreshed: () => void;
};

export type AuthSessionAccountIdentity = SignedInUserIdentity;

export type AuthSessionLaneRecoveryOptions = {
  laneKicks: AuthSessionLaneKicks;
  isShuttingDown: () => boolean;
  getAccountIdentity: () => AuthSessionAccountIdentity | null;
};

export type AuthSessionLaneRecovery = {
  onAuthSessionChange: () => void;
};

export function wireAuthSessionLaneRecovery(
  options: AuthSessionLaneRecoveryOptions
): AuthSessionLaneRecovery {
  const { laneKicks, isShuttingDown, getAccountIdentity } = options;
  let lastAccountIdentity = getAccountIdentity();
  return {
    onAuthSessionChange: () => {
      if (isShuttingDown()) {
        return;
      }
      const nextIdentity = getAccountIdentity();
      const sameAccount = sameUserIdentity(lastAccountIdentity, nextIdentity);
      lastAccountIdentity = nextIdentity;
      if (sameAccount) {
        laneKicks.noteCredentialsRefreshed();
        return;
      }
      laneKicks.noteLaneRecoverySignal();
    },
  };
}
