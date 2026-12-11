import { ReadSource } from "@repo/api/src/types/read-source";
import { ReadSourceBadge } from "@repo/app/shared/components/read-source-badge";
import {
  DESKTOP_LOCAL_READ_REASON_COPY,
  DesktopAppCoreMode,
} from "../shared-agent-sessions/desktop-app-core-mode";
import {
  useDesktopAppCoreMode,
  useDesktopLocalReadReason,
} from "../shared-agent-sessions/desktop-app-core-provider";

export function AppCoreReadSourceBadge({
  surfaceLabel,
}: Readonly<{
  surfaceLabel: string;
}>) {
  const mode = useDesktopAppCoreMode();
  const localReadReason = useDesktopLocalReadReason();
  const readSource =
    mode === DesktopAppCoreMode.Cloud ? ReadSource.Cloud : ReadSource.Local;
  return (
    <ReadSourceBadge
      detail={
        localReadReason
          ? DESKTOP_LOCAL_READ_REASON_COPY[localReadReason]
          : undefined
      }
      readSource={readSource}
      surfaceLabel={surfaceLabel}
    />
  );
}
