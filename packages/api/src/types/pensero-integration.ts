export const PENSERO_INTEGRATION_PATH = "/settings/pensero";

export type PenseroCredentialInfoResponse = {
  isSet: boolean;
  lastFour: string | null;
  baseUrl: string | null;
  teamIdentifiers?: string[];
  setAt: string | null;
};

export type SetPenseroCredentialRequest = {
  token: string;
  baseUrl?: string | null;
  teamIdentifiers?: string[];
};

export type RemovePenseroCredentialResponse = {
  deleted: true;
};

export const PenseroRouteErrorCode = {
  RolloutDisabled: "pensero_rollout_disabled",
} as const;
export type PenseroRouteErrorCode =
  (typeof PenseroRouteErrorCode)[keyof typeof PenseroRouteErrorCode];
