export const DesktopOtlpDeploymentEnvironment = {
  Stage: "stage",
  Prod: "prod",
} as const;

export type DesktopOtlpDeploymentEnvironment =
  (typeof DesktopOtlpDeploymentEnvironment)[keyof typeof DesktopOtlpDeploymentEnvironment];
