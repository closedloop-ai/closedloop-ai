import { UserIdentifier } from "@repo/analytics/components/user-identifier";
import { CollaborationProviderWrapper } from "@repo/app/documents/components/collaboration-provider-wrapper";
import { MobileBottomNav } from "@repo/app/shared/components/mobile-bottom-nav";
import { MobileBottomNavPresenceProvider } from "@repo/app/shared/components/mobile-bottom-nav-presence";
import { DevToolsOverlay } from "@repo/app/shared/dev-tools/components/dev-tools-overlay";
import { UndoKeybindingLayer } from "@repo/app/undo/components/undo-keybinding-layer";
import { UndoStackProvider } from "@repo/app/undo/hooks/use-undo-stack";
import { auth } from "@repo/auth/server";
import {
  SIDEBAR_COOKIE_NAME,
  SidebarProvider,
} from "@repo/design-system/components/ui/sidebar";
import { cookies, headers } from "next/headers";
import type { ReactNode } from "react";
import { env } from "@/env";
import { isUnreachableApiPreviewHost } from "@/lib/api-origin";
import { FrontendCaptureController } from "@/lib/frontend-capture/frontend-capture-controller";
import { ArtifactRoutePrewarm } from "./components/artifact-route-prewarm";
import { CommandPalette } from "./components/command-palette";
import { GlobalSidebar } from "./components/sidebar";
import { UnreachableApiNotice } from "./components/unreachable-api-notice";
import { WorkspaceAuthGuard } from "./components/workspace-auth-guard";

type AppLayoutProperties = {
  readonly children: ReactNode;
};

const AppLayout = async ({ children }: AppLayoutProperties) => {
  const [{ redirectToSignUp, userId }, cookieStore, headersList] =
    await Promise.all([auth(), cookies(), headers()]);

  const requestHost = headersList.get("host") ?? "";

  if (isUnreachableApiPreviewHost(requestHost)) {
    return (
      <UnreachableApiNotice
        host={requestHost}
        stableAppUrl={env.NEXT_PUBLIC_APP_URL}
      />
    );
  }

  if (!userId) {
    return redirectToSignUp();
  }

  const sidebarCookie = cookieStore.get(SIDEBAR_COOKIE_NAME);
  const sidebarDefaultOpen = sidebarCookie
    ? sidebarCookie.value === "true"
    : true;
  const host = headersList.get("x-forwarded-host") ?? requestHost;
  const sidebarEnvBadge =
    host.startsWith("localhost:") || host.startsWith("127.0.0.1:")
      ? (env.NEXT_PUBLIC_API_URL ?? "localhost")
      : null;

  return (
    <CollaborationProviderWrapper>
      <SidebarProvider defaultOpen={sidebarDefaultOpen}>
        <GlobalSidebar envBadge={sidebarEnvBadge}>
          <FrontendCaptureController />
          <ArtifactRoutePrewarm />
          <DevToolsOverlay />
          <UndoStackProvider>
            <UserIdentifier />
            <CommandPalette />
            <UndoKeybindingLayer />
            <div className="flex h-full max-h-full flex-col overflow-hidden pb-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom))] md:pb-0">
              <MobileBottomNavPresenceProvider>
                <WorkspaceAuthGuard>{children}</WorkspaceAuthGuard>
              </MobileBottomNavPresenceProvider>
            </div>
            <MobileBottomNav />
          </UndoStackProvider>
        </GlobalSidebar>
      </SidebarProvider>
    </CollaborationProviderWrapper>
  );
};

export default AppLayout;
