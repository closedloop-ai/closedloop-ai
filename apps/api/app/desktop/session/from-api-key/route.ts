import "server-only";

import { desktopContractError } from "@/app/desktop/contract";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";

export const DesktopSessionFromApiKeyRemoval = {
  Code: "DESKTOP_SESSION_FROM_API_KEY_REMOVED",
  Retryable: false,
} as const;

function handlePost() {
  return desktopContractError(
    410,
    DesktopSessionFromApiKeyRemoval.Code,
    DesktopSessionFromApiKeyRemoval.Retryable
  );
}

export const POST = withRequestCompleted(handlePost);
