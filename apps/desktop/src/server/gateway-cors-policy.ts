import { ADDITIONAL_TRUSTED_WEB_APP_ORIGINS } from "../shared/contracts.js";
import { isLoopbackIPv4 } from "../shared/network-utils.js";

export type GatewayOriginPolicy = {
  webAppOrigin: string;
  prodOriginsOnly: boolean;
};

export function sameOrigin(left: string, right: string): boolean {
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
}

export function isLoopbackOrigin(originValue: string): boolean {
  try {
    const parsed = new URL(originValue);
    const h = parsed.hostname;
    return (
      h === "localhost" ||
      h === "::1" ||
      h === "[::1]" ||
      isLoopbackIPv4(h) ||
      h.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}

export function isOriginAllowed(
  origin: string | null | undefined,
  policy: GatewayOriginPolicy
): boolean {
  if (!origin) {
    return true;
  }
  if (origin === "null") {
    return false;
  }
  if (sameOrigin(origin, policy.webAppOrigin)) {
    return true;
  }
  if (
    ADDITIONAL_TRUSTED_WEB_APP_ORIGINS.some((trusted) =>
      sameOrigin(origin, trusted)
    )
  ) {
    return true;
  }
  if (policy.prodOriginsOnly) {
    return false;
  }
  return isLoopbackOrigin(origin);
}
