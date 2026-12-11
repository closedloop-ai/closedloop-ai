"use client";

import type { BrowserSession } from "@repo/api/src/types/browser-session";
import { BROWSER_SESSION_PAGE_LIMIT_MAX } from "@repo/api/src/types/browser-session";
import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Badge } from "@repo/design-system/components/ui/badge";
import { Button } from "@repo/design-system/components/ui/button";
import { MonitorSmartphoneIcon } from "lucide-react";
import {
  useBrowserSessions,
  useRevokeBrowserSession,
} from "../../../../devices/hooks/use-browser-sessions";
import {
  describeBrowserSession,
  describeBrowserSessionPage,
} from "../../../../devices/lib/browser-session-display";
import { formatRelativeTime } from "../../../../shared/lib/date-utils";
import { SettingsPanelDataStateView } from "../../components/settings-panel-data-state-view";
import { SettingsWriteOutcomeAlert } from "../../components/settings-write-outcome-alert";
import {
  classifySettingsPanelRead,
  SettingsPanelDataState,
} from "../../lib/settings-panel-data-state";
import { BrowserSessionPageCoverageNote } from "./browser-session-page-coverage";
import {
  BROWSER_SESSION_REVOKE_FORBIDDEN_MESSAGE,
  classifyBrowserSessionRevokeError,
} from "./browser-session-revoke-outcome";
import { DevicePanelInlineEmptyState } from "./device-panel-group";

const SESSION_SUBJECT = "your browser sessions";

const SESSION_PAGE_BOUNDS = {
  limit: BROWSER_SESSION_PAGE_LIMIT_MAX,
  offset: 0,
} as const;

export function BrowserSessionsSection() {
  const sessions = useBrowserSessions(SESSION_PAGE_BOUNDS);
  const revoke = useRevokeBrowserSession();

  const dataState = classifySettingsPanelRead({
    error: sessions.error,
    hasData: sessions.data !== undefined,
    isEmpty: (sessions.data?.sessions.length ?? 0) === 0,
    isPending: sessions.isPending,
  });

  if (dataState === SettingsPanelDataState.Empty) {
    return (
      <DevicePanelInlineEmptyState
        description="You aren't signed in anywhere else right now. New sign-ins appear here."
        icon={MonitorSmartphoneIcon}
        title="No other browser sessions"
      />
    );
  }

  if (dataState !== SettingsPanelDataState.Ready || !sessions.data) {
    return (
      <SettingsPanelDataStateView
        onRetry={() => {
          sessions.refetch();
        }}
        state={dataState}
        subject={SESSION_SUBJECT}
      />
    );
  }

  const page = sessions.data;
  const coverage = describeBrowserSessionPage({
    sessions: page.sessions,
    totalCount: page.totalCount,
  });

  return (
    <div className="flex flex-col gap-3">
      <BrowserSessionPageCoverageNote coverage={coverage} />
      {page.currentSessionKnown ? null : (
        <p
          className="text-muted-foreground text-xs"
          data-browser-session-current-known="false"
        >
          We couldn't tell which of these you're signed in with right now, so
          none is marked as current.
        </p>
      )}
      <RevokeOutcomeAlert error={revoke.error} />
      <ul className="flex flex-col gap-2">
        {page.sessions.map((session) => (
          <BrowserSessionRow
            isCurrent={page.currentSessionKnown && session.isCurrentSession}
            isRevoking={revoke.isPending}
            key={session.id}
            onRevoke={() => revoke.mutate(session.id)}
            session={session}
          />
        ))}
      </ul>
    </div>
  );
}

function BrowserSessionRow({
  session,
  isCurrent,
  isRevoking,
  onRevoke,
}: Readonly<{
  session: BrowserSession;
  isCurrent: boolean;
  isRevoking: boolean;
  onRevoke: () => void;
}>) {
  const display = describeBrowserSession(session.activity);

  return (
    <li
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
      data-browser-session-current={isCurrent ? "true" : "false"}
      data-browser-session-row={session.id}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate font-medium text-sm">{display.browserLabel}</p>
          {isCurrent ? <Badge variant="secondary">This session</Badge> : null}
        </div>
        <p className="text-muted-foreground text-xs">
          {display.deviceLabel} · {display.locationLabel} · Last active{" "}
          {formatRelativeTime(session.lastActiveAt)}
        </p>
      </div>
      {isCurrent ? null : (
        <Button
          disabled={isRevoking}
          onClick={onRevoke}
          size="sm"
          variant="outline"
        >
          Sign out
        </Button>
      )}
    </li>
  );
}

function RevokeOutcomeAlert({ error }: Readonly<{ error: unknown }>) {
  if (!error) {
    return null;
  }
  const outcome = classifyBrowserSessionRevokeError(error);
  if (outcome.kind === "coded") {
    return (
      <Alert data-browser-session-revoke={outcome.code} variant="error">
        <AlertDescription>{outcome.message}</AlertDescription>
      </Alert>
    );
  }
  return (
    <div data-browser-session-revoke={outcome.state}>
      <SettingsWriteOutcomeAlert
        forbiddenMessage={BROWSER_SESSION_REVOKE_FORBIDDEN_MESSAGE}
        state={outcome.state}
      />
    </div>
  );
}
