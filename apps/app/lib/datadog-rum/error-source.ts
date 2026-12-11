export const RumErrorSource = {
  ClerkLoad: "clerk-load",
  GlobalError: "global-error",
  NextjsErrorBoundary: "nextjs-error-boundary",
  RumValidation: "rum-validation",
} as const;

export type RumErrorSource =
  (typeof RumErrorSource)[keyof typeof RumErrorSource];
