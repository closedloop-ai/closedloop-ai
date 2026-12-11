import { Badge } from "@closedloop-ai/design-system/components/ui/badge";
import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@closedloop-ai/design-system/components/ui/card";
import { ChevronRight, Plus, WandSparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cleanIpcError } from "../../clean-ipc-error";
import { createAgentCoachingApi } from "./agent-coaching-api";
import { buildActionDraft } from "./agent-coaching-drafts";
import { groundedMetricsHaveActivity } from "./agent-coaching-lookback";
import {
  type AgentCoachingAction,
  type AgentCoachingApi,
  type AgentCoachingFeedbackEvent,
  type AgentCoachingGroundedMetrics,
  type AgentCoachingLoadResult,
  type AgentCoachingTip,
  type CoachingPackInfo,
  resolveApplyKind,
} from "./agent-coaching-types";
import { CodingWrapped } from "./coding-wrapped";

type AgentCoachingTipsProps = {
  api?: AgentCoachingApi;
  lookbackDays?: number | null;
  isLookbackSettled?: boolean;
};

const CATEGORY_LABELS: Record<AgentCoachingTip["category"], string> = {
  accuracy: "Accuracy",
  capability_gap: "Unused",
  context_management: "Context",
  cost: "Cost",
  opportunity_analysis: "Opportunity",
  resilience: "Resilience",
  speed_of_delivery: "Reuse",
  token_efficiency: "Reuse",
  wall_time: "Time",
};

function formatInstallError(error: unknown): string {
  const reason = cleanIpcError(error, "");
  return reason ? `Install failed: ${reason}` : "Install failed.";
}

function appendFreshTips(
  current: AgentCoachingTip[],
  loaded: AgentCoachingTip[],
  cleared: ReadonlySet<string>
): { next: AgentCoachingTip[]; added: boolean } {
  const known = new Set(current.map((tip) => tip.id));
  const fresh = loaded.filter(
    (tip) => !(known.has(tip.id) || cleared.has(tip.id))
  );
  return { next: [...current, ...fresh], added: fresh.length > 0 };
}

const ACTIVITY_WAIT_RELOAD_DEBOUNCE_MS = 400;

type CoachingKickoffHandlers = {
  onResult: (result: AgentCoachingLoadResult) => void;
  onError: () => void;
  onFirstSettle: () => void;
};

function startCoachingKickoff(
  coachingApi: AgentCoachingApi,
  handlers: CoachingKickoffHandlers,
  lookbackDays?: number | null
): () => void {
  let cancelled = false;
  let inFlight = false;
  let firstSettled = false;
  let dirty = false;
  let unsubscribe: (() => void) | null = null;
  let reloadTimer: ReturnType<typeof setTimeout> | null = null;

  const stopWaiting = () => {
    unsubscribe?.();
    unsubscribe = null;
    dirty = false;
    if (reloadTimer !== null) {
      clearTimeout(reloadTimer);
      reloadTimer = null;
    }
  };

  const load = () => {
    if (cancelled) {
      return;
    }
    if (inFlight) {
      if (unsubscribe !== null) {
        dirty = true;
      }
      return;
    }
    inFlight = true;
    coachingApi
      .loadTips(lookbackDays)
      .then((result) => {
        if (cancelled) {
          return;
        }
        handlers.onResult(result);
        if (
          groundedMetricsHaveActivity(result.groundedMetrics) ||
          result.tips.length > 0
        ) {
          stopWaiting();
        }
      })
      .catch(() => {
        if (!cancelled) {
          handlers.onError();
        }
      })
      .finally(() => {
        inFlight = false;
        if (!(firstSettled || cancelled)) {
          firstSettled = true;
          handlers.onFirstSettle();
        }
        if (dirty && !cancelled && unsubscribe !== null) {
          dirty = false;
          scheduleReload();
        }
      });
  };

  const scheduleReload = () => {
    if (reloadTimer !== null) {
      clearTimeout(reloadTimer);
    }
    reloadTimer = setTimeout(load, ACTIVITY_WAIT_RELOAD_DEBOUNCE_MS);
  };

  unsubscribe =
    coachingApi.subscribeToActivity?.(() => {
      if (cancelled) {
        return;
      }
      scheduleReload();
    }) ?? null;

  load();

  return () => {
    cancelled = true;
    stopWaiting();
  };
}

export function AgentCoachingTips({
  api,
  isLookbackSettled = true,
  lookbackDays,
}: AgentCoachingTipsProps) {
  const coachingApi = useMemo(
    () => api ?? createAgentCoachingApi(window.desktopApi),
    [api]
  );
  const [tips, setTips] = useState<AgentCoachingTip[]>([]);
  const [activePack, setActivePack] = useState<CoachingPackInfo | null>(null);
  const [groundedMetrics, setGroundedMetrics] =
    useState<AgentCoachingGroundedMetrics | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fetchingMore, setFetchingMore] = useState(false);
  const [noNewNotice, setNoNewNotice] = useState(false);
  const [lastAction, setLastAction] = useState<string | null>(null);
  const clearedIdsRef = useRef<Set<string>>(new Set());
  const installer = useDraftInstaller(coachingApi);

  useEffect(() => {
    if (!isLookbackSettled) {
      return;
    }
    setLoading(true);
    setTips([]);
    setActivePack(null);
    setGroundedMetrics(null);
    setSelectedIndex(0);
    return startCoachingKickoff(
      coachingApi,
      {
        onError: () => {
          setTips([]);
          setActivePack(null);
          setGroundedMetrics(null);
        },
        onFirstSettle: () => setLoading(false),
        onResult: ({
          tips: loadedTips,
          activePack: pack,
          groundedMetrics: metrics,
        }) => {
          setTips(loadedTips);
          setActivePack(pack);
          setGroundedMetrics(metrics);
          setSelectedIndex(0);
        },
      },
      lookbackDays
    );
  }, [coachingApi, isLookbackSettled, lookbackDays]);

  const selectedTip = tips[selectedIndex] ?? null;

  if (loading) {
    return null;
  }

  const recordFeedback = async (
    action: AgentCoachingFeedbackEvent["action"],
    actionId?: string
  ) => {
    if (!selectedTip) {
      return;
    }
    await coachingApi.recordFeedback({
      action,
      actionId,
      category: selectedTip.category,
      createdAt: new Date().toISOString(),
      tipId: selectedTip.id,
    });
  };

  const clearSelectedTip = () => {
    if (!selectedTip) {
      return;
    }
    const clearedId = selectedTip.id;
    clearedIdsRef.current.add(clearedId);
    setTips((current) => {
      const next = current.filter((tip) => tip.id !== clearedId);
      setSelectedIndex((index) =>
        Math.min(index, Math.max(next.length - 1, 0))
      );
      return next;
    });
    setExpanded(false);
  };

  const dismissTip = async () => {
    try {
      await recordFeedback("dismissed");
    } catch {}
    setLastAction(null);
    installer.reset();
    clearSelectedTip();
  };

  const openDetails = async () => {
    if (!expanded) {
      setExpanded(true);
      try {
        await recordFeedback("details_opened");
      } catch {}
    }
  };

  const toggleDetails = async () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    await openDetails();
  };

  const handleAction = async (action: AgentCoachingAction) => {
    if (!selectedTip) {
      return;
    }
    if (action.mode === "read_only") {
      await openDetails();
      return;
    }
    if (installer.draft(selectedTip, action) === "review") {
      setLastAction(`${action.label}: review the draft below, then install`);
      return;
    }
    try {
      await recordFeedback("action_clicked", action.id);
    } catch {}
    setLastAction(`${action.label}: drafted & copied to clipboard`);
  };

  const installDraft = async () => {
    const action = installer.pendingInstall;
    if (!(action && selectedTip)) {
      return;
    }
    try {
      await recordFeedback("action_clicked", action.id);
    } catch {}
    await installer.install(clearSelectedTip);
  };

  const showNext = () => {
    if (tips.length === 0) {
      return;
    }
    setSelectedIndex((index) => (index + 1) % tips.length);
    setExpanded(false);
    setLastAction(null);
    installer.reset();
  };

  const getMoreTips = () => {
    if (fetchingMore) {
      return;
    }
    setFetchingMore(true);
    setNoNewNotice(false);
    installer.reset();
    coachingApi
      .loadTips(lookbackDays)
      .then(
        ({ tips: loadedTips, activePack: pack, groundedMetrics: metrics }) => {
          setActivePack(pack);
          setGroundedMetrics(metrics);
          setTips((current) => {
            const { next, added } = appendFreshTips(
              current,
              loadedTips,
              clearedIdsRef.current
            );
            if (!added) {
              setNoNewNotice(true);
              return current;
            }
            if (current.length === 0) {
              setSelectedIndex(0);
            }
            return next;
          });
        }
      )
      .catch(() => undefined)
      .finally(() => setFetchingMore(false));
  };

  return (
    <Card
      aria-label="Agent coaching tips"
      className="border-border"
      role="region"
    >
      <CardHeader>
        <CardTitle className="font-medium text-base">Coaching</CardTitle>
        {activePack ? (
          <CardDescription
            title={`Coaching signals supplied by the ${activePack.displayName} pack${
              activePack.version ? ` v${activePack.version}` : ""
            }`}
          >
            Powered by {activePack.displayName}
          </CardDescription>
        ) : null}
        <CardAction>
          <Button
            disabled={fetchingMore}
            onClick={getMoreTips}
            size="sm"
            type="button"
            variant="ghost"
          >
            <Plus className="size-4" />
            {fetchingMore ? "Getting more…" : "Get more tips"}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {selectedTip ? (
          <div>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1 text-left">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="accent">
                    {CATEGORY_LABELS[selectedTip.category]}
                  </Badge>
                  <span className="text-muted-foreground text-xs">
                    Tip {selectedIndex + 1} of {tips.length}
                  </span>
                </div>
                <h3 className="mt-2 font-semibold text-foreground text-sm">
                  {selectedTip.title}
                </h3>
                <p className="mt-1 text-muted-foreground text-sm">
                  {selectedTip.body}
                </p>
              </div>
              <Button
                aria-label="Dismiss coaching tip"
                onClick={dismissTip}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <X className="size-4" />
              </Button>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                onClick={toggleDetails}
                size="sm"
                type="button"
                variant="outline"
              >
                {expanded ? "Hide details" : "Details"}
              </Button>
              {tips.length > 1 ? (
                <Button
                  onClick={showNext}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Next
                  <ChevronRight className="size-4" />
                </Button>
              ) : null}
            </div>

            {expanded ? (
              <TipDetails onAction={handleAction} tip={selectedTip} />
            ) : null}
            {lastAction ? (
              <p className="mt-3 text-muted-foreground text-xs">{lastAction}</p>
            ) : null}
          </div>
        ) : null}

        {noNewNotice ? (
          <p className="text-muted-foreground text-sm">
            No new tips right now. Check back after a few more sessions.
          </p>
        ) : null}
        {selectedTip || noNewNotice ? null : (
          <p className="text-muted-foreground text-sm">
            No coaching tips right now. Use “Get more tips” to generate fresh
            ones.
          </p>
        )}

        <DraftArtifactPanel
          canInstall={Boolean(coachingApi.installArtifact)}
          installer={installer}
          onInstall={() => {
            installDraft().catch(() => undefined);
          }}
        />

        <CodingWrapped metrics={groundedMetrics} />
      </CardContent>
    </Card>
  );
}

type DraftInstaller = ReturnType<typeof useDraftInstaller>;

function DraftArtifactPanel({
  installer,
  canInstall,
  onInstall,
}: {
  installer: DraftInstaller;
  canInstall: boolean;
  onInstall: () => void;
}) {
  if (!installer.draftText) {
    return null;
  }
  return (
    <div>
      <h4 className="font-medium text-foreground text-xs uppercase tracking-wide">
        Drafted artifact
      </h4>
      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-muted/30 p-3 text-muted-foreground text-xs">
        {installer.draftText}
      </pre>
      {installer.pendingInstall && canInstall ? (
        <Button
          className="mt-2"
          disabled={installer.installing}
          onClick={onInstall}
          size="sm"
          type="button"
          variant="secondary"
        >
          <WandSparkles className="size-4" />
          {installer.installing
            ? "Installing…"
            : `Install (${installer.pendingInstall.label})`}
        </Button>
      ) : null}
      {installer.installResult ? (
        <p className="mt-2 whitespace-pre-wrap text-[var(--destructive)] text-xs">
          {installer.installResult}
        </p>
      ) : null}
    </div>
  );
}

function useDraftInstaller(coachingApi: AgentCoachingApi) {
  const [draftText, setDraftText] = useState<string | null>(null);
  const [pendingInstall, setPendingInstall] =
    useState<AgentCoachingAction | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installResult, setInstallResult] = useState<string | null>(null);

  const reset = () => {
    setDraftText(null);
    setPendingInstall(null);
    setInstallResult(null);
  };

  const draft = (
    tip: AgentCoachingTip,
    action: AgentCoachingAction
  ): "review" | "drafted" => {
    const text = buildActionDraft(tip, action);
    setDraftText(text);
    setInstallResult(null);
    if (action.mode === "confirm_then_apply" && coachingApi.installArtifact) {
      setPendingInstall(action);
      return "review";
    }
    setPendingInstall(null);
    if (typeof navigator !== "undefined") {
      navigator.clipboard?.writeText?.(text)?.catch(() => {});
    }
    return "drafted";
  };

  const install = async (onApplied: () => void): Promise<void> => {
    const installArtifact = coachingApi.installArtifact;
    if (!(draftText && installArtifact)) {
      return;
    }
    setInstalling(true);
    try {
      const kind = pendingInstall
        ? resolveApplyKind(pendingInstall)
        : undefined;
      await installArtifact(draftText, undefined, kind);
      reset();
      onApplied();
    } catch (error) {
      setInstallResult(formatInstallError(error));
      setPendingInstall(null);
    } finally {
      setInstalling(false);
    }
  };

  return {
    draft,
    draftText,
    install,
    installing,
    installResult,
    pendingInstall,
    reset,
  };
}

function TipDetails({
  onAction,
  tip,
}: {
  onAction: (action: AgentCoachingAction) => void;
  tip: AgentCoachingTip;
}) {
  return (
    <div className="mt-4 grid gap-4 border-border border-t pt-4">
      <div className="grid gap-1">
        <h4 className="font-medium text-foreground text-xs uppercase tracking-wide">
          Why
        </h4>
        <p className="text-muted-foreground text-sm">
          {tip.detail.whyThisRecommendation}
        </p>
      </div>

      <div className="grid gap-2">
        <h4 className="font-medium text-foreground text-xs uppercase tracking-wide">
          Evidence
        </h4>
        <ul className="grid gap-1 text-muted-foreground text-sm">
          {tip.evidence.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>

      {tip.detail.candidateFromThisDryRun ? (
        <div className="rounded-md border border-border bg-muted/30 p-3">
          <p className="font-medium text-foreground text-sm">
            {tip.detail.candidateFromThisDryRun.moveThis}
          </p>
          <p className="mt-1 text-muted-foreground text-sm">
            Estimated savings:{" "}
            {tip.detail.candidateFromThisDryRun.estimatedTokenSavingsPercent}%
            of repeated probe tokens.
          </p>
        </div>
      ) : null}

      <div className="grid gap-2">
        <h4 className="font-medium text-foreground text-xs uppercase tracking-wide">
          Actions
        </h4>
        <div className="flex flex-wrap gap-2">
          {tip.actions.map((action) => (
            <Button
              key={action.id}
              onClick={() => onAction(action)}
              size="sm"
              type="button"
              variant={
                action.mode === "confirm_then_apply" ? "outline" : "secondary"
              }
            >
              <WandSparkles className="size-4" />
              {action.label}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
