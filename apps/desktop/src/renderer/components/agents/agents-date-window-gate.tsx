import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import {
  AgentComponentsDataSourceProvider,
  useAgentComponentsDataSource,
} from "@repo/app/agents/data-source/provider";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { AGENTS_LOCAL_DATE_WINDOW_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { type ReactNode, useMemo } from "react";
import { DesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-mode";
import { useDesktopAppCoreMode } from "../../shared-agent-sessions/desktop-app-core-provider";
import { withLocalDateWindowWithheld } from "../../shared-agent-sessions/local-agent-components-data-source";

export function DesktopAgentsDateWindowGate({
  children,
}: Readonly<{ children: ReactNode }>) {
  const mode = useDesktopAppCoreMode();
  const source = useAgentComponentsDataSource();
  const localDateWindowEnabled = useFeatureFlagEnabled(
    AGENTS_LOCAL_DATE_WINDOW_FEATURE_FLAG_KEY
  );
  const gated = useMemo<AgentComponentsDataSource>(() => {
    if (mode !== DesktopAppCoreMode.Local || localDateWindowEnabled) {
      return source;
    }
    return withLocalDateWindowWithheld(source);
  }, [mode, source, localDateWindowEnabled]);

  return (
    <AgentComponentsDataSourceProvider dataSource={gated}>
      {children}
    </AgentComponentsDataSourceProvider>
  );
}
