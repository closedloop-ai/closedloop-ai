export const ConnectionSecurityMode = {
  Enhanced: "enhanced",
  SigningUnavailable: "signing_unavailable",
  Standard: "standard",
  Unconfigured: "unconfigured",
} as const;

export type ConnectionSecurityMode =
  (typeof ConnectionSecurityMode)[keyof typeof ConnectionSecurityMode];

export type ConnectionSecurityStatus = {
  detail: string;
  mode: ConnectionSecurityMode;
};
