import type { AgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import { createHttpAgentComponentsDataSource } from "@repo/app/agents/data-source/agent-components-data-source";
import { AgentComponentsLiveBridge } from "@repo/app/agents/data-source/agent-components-live-bridge";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { createHttpAgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsLiveBridge } from "@repo/app/agents/data-source/agent-sessions-live-bridge";
import {
  AgentComponentsDataSourceProvider,
  AgentSessionsDataSourceProvider,
} from "@repo/app/agents/data-source/provider";
import type { ApiAdapter } from "@repo/app/shared/api/api-adapter";
import { ApiAdapterProvider } from "@repo/app/shared/api/provider";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { SettingsHostAdapterProvider } from "@repo/app/shared/settings-host/provider";
import { createHttpTraceCommentsDataSource } from "@repo/app/shared/trace-comments/trace-comments-data-source";
import { TraceCommentsDataSourceProvider } from "@repo/app/shared/trace-comments/trace-comments-provider";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useRef,
} from "react";
import { useSyncConsentRecord } from "../components/onboarding/use-sync-consent-record";
import { DesktopFeatureFlagProvider } from "../feature-flags/desktop-feature-flag-provider";
import { DesktopRealtimeProvider } from "../realtime/desktop-realtime-provider";
import { useRendererExceptionReporter } from "../renderer-exception-reporter";
import { createDesktopSettingsHostAdapter } from "../settings-host/desktop-settings-host-adapter";
import { DesktopBranchesConsumptionProvider } from "../shared-branches/desktop-branches-consumption";
import { useAppCoreQueryIdentity } from "./app-core-query-identity";
import { createDesktopCloudApiAdapter } from "./cloud-api-adapter";
import { CloudSessionsSyncBridge } from "./cloud-sessions-sync-bridge";
import { createDesktopCloudPrimaryAgentSessionsDataSource } from "./desktop-agent-sessions-data-source";
import {
  DesktopAppCoreMode,
  DesktopAppCoreModeContext,
  DesktopLocalReadReason,
  resolveDesktopAppCoreMode,
  resolveDesktopLocalReadReason,
} from "./desktop-app-core-mode";
import { DesktopAuthProvider, useDesktopAuth } from "./desktop-auth-provider";
import { DesktopParsingBugFlagProvider } from "./desktop-parsing-bug-flag-provider";
import { DesktopTranscriptTransportProvider } from "./desktop-transcript-transport";
import { DesktopWebUrlProvider } from "./desktop-web-url-provider";
import { InsightsLiveBridge } from "./insights-live-bridge";
import { createLocalAgentComponentsDataSource } from "./local-agent-components-data-source";
import { createLocalAgentSessionsDataSource } from "./local-agent-sessions-data-source";
import { applyDesktopSessionsListPollDefaults } from "./sessions-list-poll-defaults";
import { useOnlineStatus } from "./use-online-status";

const DesktopLocalReadReasonContext = createContext<
  DesktopLocalReadReason | undefined
>(DesktopLocalReadReason.SignedOut);

export function useDesktopAppCoreMode(): DesktopAppCoreMode {
  return useContext(DesktopAppCoreModeContext);
}

export function useDesktopLocalReadReason():
  | DesktopLocalReadReason
  | undefined {
  return useContext(DesktopLocalReadReasonContext);
}

export function DesktopAppCoreProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <DesktopAuthProvider>
      <DesktopFeatureFlagProvider>
        <DesktopTranscriptTransportProvider>
          <DesktopAppCoreModeStack>{children}</DesktopAppCoreModeStack>
        </DesktopTranscriptTransportProvider>
      </DesktopFeatureFlagProvider>
    </DesktopAuthProvider>
  );
}

type DesktopAppCoreStack = {
  mode: DesktopAppCoreMode;
  queryClient: QueryClient;
  apiAdapter: ApiAdapter;
  localAgentComponentsDataSource: AgentComponentsDataSource;
  localAgentSessionsDataSource: AgentSessionsDataSource;
};

function DesktopAppCoreModeStack({
  children,
}: Readonly<{ children: ReactNode }>) {
  const { state } = useDesktopAuth();
  const isOnline = useOnlineStatus();
  const consent = useSyncConsentRecord(state.userId);
  const modeInput = useMemo(
    () => ({
      isOnline,
      status: state.status,
    }),
    [isOnline, state.status]
  );
  const mode = resolveDesktopAppCoreMode(modeInput);
  const localReadReason = resolveDesktopLocalReadReason(modeInput);
  const stack = useDesktopAppCoreStack(mode);
  useAppCoreQueryIdentity(
    stack.queryClient,
    state.userId,
    state.organizationId
  );
  const settingsHostAdapter = useMemo(
    () =>
      createDesktopSettingsHostAdapter(
        window.desktopApi,
        state.organizationId,
        consent.refresh
      ),
    [consent.refresh, state.organizationId]
  );

  return (
    <DesktopLocalReadReasonContext.Provider value={localReadReason}>
      <DesktopAppCoreModeContext.Provider value={mode}>
        <DesktopBranchesConsumptionProvider
          readsCloud={mode === DesktopAppCoreMode.Cloud}
        >
          <QueryClientProvider client={stack.queryClient} key={stack.mode}>
            <ApiAdapterProvider adapter={stack.apiAdapter}>
              <DesktopRealtimeProvider
                enabled={stack.mode === DesktopAppCoreMode.Cloud}
              >
                <SettingsHostAdapterProvider adapter={settingsHostAdapter}>
                  <DesktopAgentComponentsViewSource
                    localSource={stack.localAgentComponentsDataSource}
                    mode={stack.mode}
                  >
                    <AgentComponentsLiveBridge />
                    <DesktopTraceCommentsSource>
                      <AgentSessionsDataSourceProvider
                        dataSource={stack.localAgentSessionsDataSource}
                      >
                        <InsightsLiveBridge />
                        {stack.mode === DesktopAppCoreMode.Local ? (
                          <AgentSessionsLiveBridge />
                        ) : (
                          <CloudSessionsSyncBridge />
                        )}
                        <DesktopSessionsViewSource
                          localSource={stack.localAgentSessionsDataSource}
                          mode={stack.mode}
                          organizationId={state.organizationId}
                          userId={state.userId}
                        >
                          <DesktopParsingBugFlagProvider>
                            <DesktopWebUrlProvider>
                              {children}
                            </DesktopWebUrlProvider>
                          </DesktopParsingBugFlagProvider>
                        </DesktopSessionsViewSource>
                      </AgentSessionsDataSourceProvider>
                    </DesktopTraceCommentsSource>
                  </DesktopAgentComponentsViewSource>
                </SettingsHostAdapterProvider>
              </DesktopRealtimeProvider>
            </ApiAdapterProvider>
          </QueryClientProvider>
        </DesktopBranchesConsumptionProvider>
      </DesktopAppCoreModeContext.Provider>
    </DesktopLocalReadReasonContext.Provider>
  );
}

function DesktopSessionsViewSource({
  mode,
  localSource,
  organizationId,
  userId,
  children,
}: Readonly<{
  mode: DesktopAppCoreMode;
  localSource: AgentSessionsDataSource;
  organizationId: string | null;
  userId: string | null;
  children: ReactNode;
}>) {
  const apiClient = useApiClient();
  const reportException = useRendererExceptionReporter();
  const source = useMemo(() => {
    if (mode !== DesktopAppCoreMode.Cloud) {
      return localSource;
    }
    const cloudSource = createHttpAgentSessionsDataSource(apiClient);
    return createDesktopCloudPrimaryAgentSessionsDataSource({
      cloudSource,
      identity: { organizationId, userId },
      localSource,
      reportCloudReadFailure: reportException,
    });
  }, [mode, apiClient, localSource, organizationId, reportException, userId]);
  return (
    <AgentSessionsDataSourceProvider dataSource={source}>
      {children}
    </AgentSessionsDataSourceProvider>
  );
}

function DesktopAgentComponentsViewSource({
  mode,
  localSource,
  children,
}: Readonly<{
  mode: DesktopAppCoreMode;
  localSource: AgentComponentsDataSource;
  children: ReactNode;
}>) {
  const apiClient = useApiClient();
  const source = useMemo(
    () =>
      mode === DesktopAppCoreMode.Cloud
        ? createHttpAgentComponentsDataSource(apiClient)
        : localSource,
    [mode, apiClient, localSource]
  );
  return (
    <AgentComponentsDataSourceProvider dataSource={source}>
      {children}
    </AgentComponentsDataSourceProvider>
  );
}

function DesktopTraceCommentsSource({
  children,
}: Readonly<{ children: ReactNode }>) {
  const apiClient = useApiClient();
  const source = useMemo(
    () => createHttpTraceCommentsDataSource(apiClient),
    [apiClient]
  );
  return (
    <TraceCommentsDataSourceProvider dataSource={source}>
      {children}
    </TraceCommentsDataSourceProvider>
  );
}

function useDesktopAppCoreStack(mode: DesktopAppCoreMode): DesktopAppCoreStack {
  const stackRef = useRef<{
    mode: DesktopAppCoreMode;
    stack: DesktopAppCoreStack;
  } | null>(null);
  if (stackRef.current?.mode !== mode) {
    stackRef.current = { mode, stack: createDesktopAppCoreStack(mode) };
  }
  return stackRef.current.stack;
}

function createDesktopAppCoreStack(
  mode: DesktopAppCoreMode
): DesktopAppCoreStack {
  return {
    mode,
    queryClient: createQueryClientForMode(mode),
    apiAdapter: createDesktopCloudApiAdapter(window.desktopApi),
    localAgentComponentsDataSource: createLocalAgentComponentsDataSource(
      window.desktopApi
    ),
    localAgentSessionsDataSource: createLocalAgentSessionsDataSource(
      window.desktopApi
    ),
  };
}

function createQueryClientForMode(mode: DesktopAppCoreMode): QueryClient {
  if (mode === DesktopAppCoreMode.Cloud) {
    return makeQueryClient({
      refetchOnWindowFocus: true,
      refetchOnReconnect: false,
    });
  }
  const client = makeQueryClient({
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: "always",
  });
  applyDesktopSessionsListPollDefaults(client);
  return client;
}
