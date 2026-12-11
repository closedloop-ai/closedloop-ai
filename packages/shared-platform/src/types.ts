export type GatewayDetectionState = {
  detected: boolean;
  loading: boolean;
  port: number | null;
  version: string | null;
  machineName: string | null;
  gatewayId: string | null;
  capabilities: Record<string, unknown> | null;
  onboardingCompleted: boolean | null;
  checkedAt: number | null;
};
