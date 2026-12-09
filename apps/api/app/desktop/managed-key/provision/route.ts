import "server-only";

import type { DesktopManagedKeyProvisionResponse } from "@/app/desktop/contract";
import { withDesktopSessionAuth } from "@/lib/auth/with-desktop-session-auth";
import { handleManagedKeyProvision } from "./service";

export const POST = withDesktopSessionAuth<
  DesktopManagedKeyProvisionResponse,
  "/desktop/managed-key/provision"
>((authContext, request) => handleManagedKeyProvision(authContext, request));
