import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@closedloop-ai/design-system/components/ui/alert";
import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { SettingsPanelId } from "@repo/api/src/types/settings-panel";
import { buildSettingsPanelRoute } from "@repo/api/src/types/settings-route-links";
import { LinkIcon } from "lucide-react";
import { z } from "zod";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { useDesktopAuthOptional } from "../../shared-agent-sessions/desktop-auth-provider";
import { useDesktopIdentity } from "../../shared-agent-sessions/use-desktop-identity";
import { useWebAppOrigin } from "../../shared-agent-sessions/use-web-app-origin";
import {
  COMPUTE_TARGET_LINK_BLOCK_ACTION_LABEL,
  COMPUTE_TARGET_LINK_BLOCK_TITLE,
} from "./compute-target-link-block-copy";

const linkBlockSchema = z.object({
  refusedComputeTargetId: z.string().nullable(),
  refusedBatchCount: z.number().int().min(1),
  firstRefusedAt: z.string().min(1),
});

export type ComputeTargetLinkBlockView = z.infer<typeof linkBlockSchema>;

export function parseComputeTargetLinkBlock(
  value: unknown
): ComputeTargetLinkBlockView | null {
  const parsed = linkBlockSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function ComputeTargetLinkBlockAlert({
  block,
}: {
  block: ComputeTargetLinkBlockView | null;
}) {
  return block ? <LinkBlockAlertBody /> : null;
}

function LinkBlockAlertBody() {
  const authState = useDesktopAuthOptional()?.state ?? null;
  const { identity } = useDesktopIdentity(
    authState?.status ?? DesktopAuthStatus.SignedOut,
    authState?.userId ?? null
  );
  const { origin: webAppOrigin } = useWebAppOrigin();
  const organizationSlug = identity?.organizationSlug ?? null;
  const connectedDevicesHref =
    organizationSlug && webAppOrigin
      ? `${webAppOrigin}/${organizationSlug}${buildSettingsPanelRoute({
          panel: SettingsPanelId.ConnectedDevices,
        })}`
      : null;
  return (
    <Alert variant="destructive">
      <LinkIcon aria-hidden="true" className="size-4" />
      <AlertTitle>{COMPUTE_TARGET_LINK_BLOCK_TITLE}</AlertTitle>
      <AlertDescription className="space-y-2">
        <p>
          Your workspace is not accepting this machine&apos;s compute target, so
          uploads have stopped. Nothing captured locally has been lost, and none
          of it is reaching the cloud. Link this machine to the account you are
          signed in to to resume syncing.
        </p>
        {connectedDevicesHref === null ? null : (
          <Button asChild size="sm" variant="outline">
            <a href={connectedDevicesHref} rel="noreferrer" target="_blank">
              {COMPUTE_TARGET_LINK_BLOCK_ACTION_LABEL}
            </a>
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
