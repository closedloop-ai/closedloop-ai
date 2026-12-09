import { Observability } from "../telemetry/observability.js";

export type ConnectionLifecycleReporter = {
  recordRegistration(computeTargetId: string): void;
  reportOnline(computeTargetId: string): void;
  reportLost(reason?: string): void;
  reportDegraded(error: string): void;
};

export function createConnectionLifecycleReporter(): ConnectionLifecycleReporter {
  let reportedDegradedError: string | null = null;

  return {
    recordRegistration(computeTargetId) {
      Observability.setTargetId(computeTargetId);
    },
    reportOnline(computeTargetId) {
      reportedDegradedError = null;
      Observability.connectionEstablished(
        computeTargetId,
        process.env.NODE_ENV ?? "production"
      );
    },
    reportLost(reason) {
      Observability.connectionLost(reason);
    },
    reportDegraded(error) {
      if (error === reportedDegradedError) {
        return;
      }
      reportedDegradedError = error;
      Observability.connectionDegraded(error);
    },
  };
}
