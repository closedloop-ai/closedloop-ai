"use client";

import { PenseroRouteErrorCode } from "@repo/api/src/types/pensero-integration";
import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import { toast } from "@repo/design-system/components/ui/sonner";
import { CheckCircleIcon, GaugeIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import {
  usePenseroIntegrationInfo,
  useRemovePenseroCredential,
  useSetPenseroCredential,
} from "../../../../pensero/hooks/use-pensero-integration";
import { ApiError } from "../../../../shared/api/api-error";
import { useFeatureFlagEnabledOptional } from "../../../../shared/feature-flags/use-feature-flag-enabled";
import { formatDateTime } from "../../../../shared/lib/date-utils";
import { PENSERO_TEAM_IDENTIFIERS_FEATURE_FLAG_KEY } from "../../../../shared/lib/feature-flags";
import { IntegrationConnectionCard } from "../../components/integration-connection-card";
import { IntegrationDisconnectDialog } from "../../components/integration-disconnect-dialog";
import { SettingsPanelDataStateView } from "../../components/settings-panel-data-state-view";
import { SettingsWriteOutcomeAlert } from "../../components/settings-write-outcome-alert";
import {
  classifySettingsPanelError,
  classifySettingsPanelRead,
  resolveGatedSettingsPanelState,
  SettingsPanelDataState,
} from "../../lib/settings-panel-data-state";

const CARD_TITLE = "Pensero";
const CARD_DESCRIPTION = "Store this organization's Pensero API credential.";
const PENSERO_SUBJECT = "your Pensero credentials";
const PENSERO_FORBIDDEN_MESSAGE =
  "That change needs an organization admin. The Pensero credential is unchanged.";

const STORED_TITLE = "Credential stored";
const NOT_STORED_TITLE = "No credential stored";

const TOKEN_FIELD_ID = "pensero-api-token";
const BASE_URL_FIELD_ID = "pensero-base-url";
const TEAM_IDENTIFIERS_FIELD_ID = "pensero-team-identifiers";

function parseTeamIdentifiers(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function reportWriteFailure(
  error: unknown,
  fallback: string
): SettingsPanelDataState | null {
  const state = isRolloutRefusal(error)
    ? SettingsPanelDataState.Failed
    : classifySettingsPanelError(error);
  if (state === SettingsPanelDataState.Failed) {
    toast.error(toErrorMessage(error, fallback));
    return null;
  }
  return state;
}

function isRolloutRefusal(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.code === PenseroRouteErrorCode.RolloutDisabled
  );
}

function toErrorMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message.trim() : "";
  return message.length > 0 ? message : fallback;
}

type PenseroCredentialCardProps = {
  isAdmin: boolean;
  accessState?: SettingsPanelDataState;
  onAccessRetry?: () => void;
};

export function PenseroCredentialCard({
  isAdmin,
  accessState = SettingsPanelDataState.Ready,
  onAccessRetry,
}: Readonly<PenseroCredentialCardProps>) {
  const infoQuery = usePenseroIntegrationInfo();
  const info = infoQuery.data;
  const setCredential = useSetPenseroCredential();
  const removeCredential = useRemovePenseroCredential();

  const [token, setToken] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [teamIdentifiersDraft, setTeamIdentifiersDraft] = useState<
    string | null
  >(null);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [writeOutcome, setWriteOutcome] =
    useState<SettingsPanelDataState | null>(null);
  const isTeamIdentifiersEnabled = useFeatureFlagEnabledOptional(
    PENSERO_TEAM_IDENTIFIERS_FEATURE_FLAG_KEY
  );

  const isConnected = info?.isSet ?? false;
  const storedTeamIdentifiers = (info?.teamIdentifiers ?? []).join(", ");
  const teamIdentifiers = teamIdentifiersDraft ?? storedTeamIdentifiers;

  const isMutating = setCredential.isPending || removeCredential.isPending;

  const handleSave = async () => {
    setWriteOutcome(null);
    try {
      await setCredential.mutateAsync({
        token,
        baseUrl: baseUrl === "" ? null : baseUrl,
        ...(isTeamIdentifiersEnabled
          ? { teamIdentifiers: parseTeamIdentifiers(teamIdentifiers) }
          : {}),
      });
      setToken("");
      setBaseUrl("");
      setTeamIdentifiersDraft(null);
      toast.success("Pensero credential saved");
    } catch (error) {
      setWriteOutcome(
        reportWriteFailure(error, "Failed to save the Pensero credential.")
      );
    }
  };

  const handleDisconnect = async () => {
    setWriteOutcome(null);
    try {
      await removeCredential.mutateAsync();
      setDisconnectOpen(false);
      toast.success("Pensero disconnected");
    } catch (error) {
      const outcome = reportWriteFailure(
        error,
        "Failed to disconnect Pensero."
      );
      setWriteOutcome(outcome);
      if (outcome !== null) {
        setDisconnectOpen(false);
      }
    }
  };

  const readState = classifySettingsPanelRead({
    error: infoQuery.error,
    hasData: info !== undefined,
    isEmpty: false,
    isPending: infoQuery.isPending,
  });
  const accessSettled = accessState === SettingsPanelDataState.Ready;
  const dataState = resolveGatedSettingsPanelState(accessState, readState);
  const retryRead = accessSettled ? () => infoQuery.refetch() : onAccessRetry;

  if (dataState !== SettingsPanelDataState.Ready) {
    return <PenseroUnreadCard onRetry={retryRead} state={dataState} />;
  }

  return (
    <>
      <IntegrationConnectionCard
        actions={
          isConnected && isAdmin ? (
            <Button
              disabled={isMutating}
              onClick={() => setDisconnectOpen(true)}
              variant="outline"
            >
              {removeCredential.isPending ? (
                <>
                  <Loader2Icon className="h-4 w-4 animate-spin" />
                  Disconnecting...
                </>
              ) : (
                "Disconnect"
              )}
            </Button>
          ) : undefined
        }
        description={CARD_DESCRIPTION}
        statusDescription={
          isConnected ? (
            <PenseroConnectedStatus
              baseUrl={info?.baseUrl ?? null}
              lastFour={info?.lastFour ?? null}
              setAt={info?.setAt ?? null}
              teamIdentifiers={
                isTeamIdentifiersEnabled ? (info?.teamIdentifiers ?? []) : null
              }
            />
          ) : (
            "Add a Pensero API token for this organization."
          )
        }
        statusIcon={
          isConnected ? (
            <CheckCircleIcon className="h-5 w-5 text-success" />
          ) : undefined
        }
        statusTitle={isConnected ? STORED_TITLE : NOT_STORED_TITLE}
        title={CARD_TITLE}
        titleIcon={<GaugeIcon className="h-5 w-5 text-muted-foreground" />}
      >
        <SettingsWriteOutcomeAlert
          forbiddenMessage={PENSERO_FORBIDDEN_MESSAGE}
          state={writeOutcome}
        />
        {isAdmin ? (
          <PenseroCredentialForm
            baseUrl={baseUrl}
            isBlocked={isMutating}
            isConnected={isConnected}
            isSaving={setCredential.isPending}
            onBaseUrlChange={setBaseUrl}
            onSave={handleSave}
            onTeamIdentifiersChange={setTeamIdentifiersDraft}
            onTokenChange={setToken}
            showTeamIdentifiers={isTeamIdentifiersEnabled}
            teamIdentifiers={teamIdentifiers}
            token={token}
          />
        ) : (
          <p className="text-muted-foreground text-sm">
            Only organization admins can change the Pensero credential.
          </p>
        )}
      </IntegrationConnectionCard>

      <IntegrationDisconnectDialog
        description="Are you sure you want to remove the Pensero credential? It will be deleted and you will need to enter it again."
        isPending={removeCredential.isPending}
        onConfirm={handleDisconnect}
        onOpenChange={setDisconnectOpen}
        open={disconnectOpen}
        title="Disconnect Pensero"
      />
    </>
  );
}

function PenseroUnreadCard({
  state,
  onRetry,
}: Readonly<{ state: SettingsPanelDataState; onRetry?: () => void }>) {
  return (
    <IntegrationConnectionCard
      description={CARD_DESCRIPTION}
      title={CARD_TITLE}
      titleIcon={<GaugeIcon className="h-5 w-5 text-muted-foreground" />}
    >
      <SettingsPanelDataStateView
        onRetry={onRetry}
        state={state}
        subject={PENSERO_SUBJECT}
      />
    </IntegrationConnectionCard>
  );
}

function PenseroConnectedStatus({
  lastFour,
  baseUrl,
  setAt,
  teamIdentifiers,
}: Readonly<{
  lastFour: string | null;
  baseUrl: string | null;
  setAt: string | null;
  teamIdentifiers: readonly string[] | null;
}>) {
  return (
    <>
      {lastFour ? (
        <p>
          Token ending in{" "}
          <span className="font-mono text-xs">****{lastFour}</span>
        </p>
      ) : null}
      <p>{baseUrl ?? "Using the default Pensero API endpoint"}</p>
      {teamIdentifiers ? (
        <p>
          {teamIdentifiers.length > 0
            ? `Teams: ${teamIdentifiers.join(", ")}`
            : "All teams"}
        </p>
      ) : null}
      {setAt ? <p>Set {formatDateTime(setAt)}</p> : null}
    </>
  );
}

function PenseroCredentialForm({
  token,
  baseUrl,
  teamIdentifiers,
  isConnected,
  isBlocked,
  isSaving,
  showTeamIdentifiers,
  onTokenChange,
  onBaseUrlChange,
  onTeamIdentifiersChange,
  onSave,
}: Readonly<{
  token: string;
  baseUrl: string;
  teamIdentifiers: string;
  isConnected: boolean;
  isBlocked: boolean;
  isSaving: boolean;
  showTeamIdentifiers: boolean;
  onTokenChange: (value: string) => void;
  onBaseUrlChange: (value: string) => void;
  onTeamIdentifiersChange: (value: string) => void;
  onSave: () => void;
}>) {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={TOKEN_FIELD_ID}>
          {isConnected ? "Replace API token" : "API token"}
        </Label>
        <Input
          autoComplete="off"
          id={TOKEN_FIELD_ID}
          onChange={(event) => onTokenChange(event.target.value)}
          placeholder="tk_...:sk_..."
          type="password"
          value={token}
        />
        <p className="text-muted-foreground text-xs">
          {isConnected
            ? "Entering a new token replaces the stored one. The current token is never shown."
            : "Stored encrypted and never shown again after you save it."}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor={BASE_URL_FIELD_ID}>API endpoint (optional)</Label>
        <Input
          autoComplete="off"
          id={BASE_URL_FIELD_ID}
          onChange={(event) => onBaseUrlChange(event.target.value)}
          placeholder="https://pensero.ai/api"
          type="url"
          value={baseUrl}
        />
        <p className="text-muted-foreground text-xs">
          Must be an https:// URL. Leave empty to use this deployment's default.
        </p>
      </div>

      {showTeamIdentifiers ? (
        <div className="space-y-2">
          <Label htmlFor={TEAM_IDENTIFIERS_FIELD_ID}>
            Pensero teams (optional)
          </Label>
          <Input
            autoComplete="off"
            id={TEAM_IDENTIFIERS_FIELD_ID}
            onChange={(event) => onTeamIdentifiersChange(event.target.value)}
            placeholder="Engineering, Platform"
            type="text"
            value={teamIdentifiers}
          />
          <p className="text-muted-foreground text-xs">
            Comma-separated Pensero team identifiers. Leave empty to include
            every team.
          </p>
        </div>
      ) : null}

      <Button disabled={token.trim() === "" || isBlocked} onClick={onSave}>
        {isSaving ? (
          <>
            <Loader2Icon className="h-4 w-4 animate-spin" />
            Saving...
          </>
        ) : (
          "Save"
        )}
      </Button>
    </div>
  );
}
