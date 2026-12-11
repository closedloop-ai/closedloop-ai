import { isLocalTrustedAuthActive } from "@repo/auth/auth-mode";

export const ROOT_LAYOUT_FAILURE_VALIDATION_HEADER =
  "x-root-layout-failure-validation";

export const ROOT_LAYOUT_FAILURE_VALIDATION_HEADER_VALUE = "1";

export function isRootLayoutFailureValidationRequest(
  gate: string | undefined,
  requestHeaders: Pick<Headers, "get">
): boolean {
  return (
    gate === "true" &&
    requestHeaders.get(ROOT_LAYOUT_FAILURE_VALIDATION_HEADER) ===
      ROOT_LAYOUT_FAILURE_VALIDATION_HEADER_VALUE &&
    isLocalTrustedAuthActive()
  );
}
