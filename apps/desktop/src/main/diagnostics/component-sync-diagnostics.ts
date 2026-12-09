import { gatewayLog } from "../logging/gateway-logger.js";

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type TransitionLogger = {
  note(level: "info" | "warn", outcome: string, message: string): void;
  set(outcome: string): void;
};

export function createTransitionLogger(
  tag: string,
  format: (message: string) => string = (message) => message
): TransitionLogger {
  let lastOutcome: string | null = null;
  return {
    note(level, outcome, message) {
      if (outcome === lastOutcome) {
        return;
      }
      lastOutcome = outcome;
      gatewayLog[level](tag, format(message));
    },
    set(outcome) {
      lastOutcome = outcome;
    },
  };
}
