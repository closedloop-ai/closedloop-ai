import { type ReactNode, Suspense } from "react";
import { lazyWithRetry } from "../lazy-with-retry";
import { NavId } from "../navigation/route-table";

const DesktopSettingsModal = lazyWithRetry(() =>
  import("./desktop-settings-modal").then((m) => ({
    default: m.DesktopSettingsModal,
  }))
);

export function DesktopSettingsModalHost({
  requestedNavId,
  returnHref,
}: {
  requestedNavId: NavId | null;
  returnHref: string;
}): ReactNode {
  if (requestedNavId !== NavId.Settings) {
    return null;
  }
  return (
    <Suspense fallback={null}>
      <DesktopSettingsModal returnHref={returnHref} />
    </Suspense>
  );
}
