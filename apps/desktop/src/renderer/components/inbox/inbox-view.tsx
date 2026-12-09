import {
  type InboxArtifactTarget,
  InboxV2Host,
} from "@repo/app/inbox/components/inbox-v2-host";
import { hrefForNavId, NavId } from "../../navigation/route-table";
import { renderDesktopArtifact } from "./desktop-artifact-embed";
import { DesktopSignedInGate } from "./desktop-signed-in-gate";

export function InboxView() {
  return (
    <DesktopSignedInGate>
      {(organizationId) => (
        <InboxV2Host
          key={organizationId}
          renderArtifact={renderInboxArtifact}
        />
      )}
    </DesktopSignedInGate>
  );
}

function renderInboxArtifact(target: InboxArtifactTarget) {
  return renderDesktopArtifact(target, hrefForNavId(NavId.Inbox));
}
