import { parseSettingsRouteParams } from "@repo/api/src/types/settings-route";
import {
  type SettingsDismissal,
  SettingsDismissMode,
} from "@repo/app/settings/v2/components/settings-dismissal";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useMemo } from "react";
import { useRendererExceptionReporter } from "../renderer-exception-reporter";
import { DesktopSettingsV2Root } from "./desktop-settings-v2-root";

const COLD_DISMISSAL: SettingsDismissal = { mode: SettingsDismissMode.Cold };

export function DesktopSettingsModal({
  returnHref,
}: Readonly<{ returnHref: string }>) {
  const searchParams = useSearchParamsValue();
  const reportException = useRendererExceptionReporter();
  const routeParams = useMemo(() => {
    const parsed = parseSettingsRouteParams(searchParams);
    return { ...parsed, returnTo: parsed.returnTo ?? returnHref };
  }, [returnHref, searchParams]);

  return (
    <DesktopSettingsV2Root
      dismissal={COLD_DISMISSAL}
      reportException={reportException}
      routeParams={routeParams}
    />
  );
}
