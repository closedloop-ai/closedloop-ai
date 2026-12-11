"use client";

import { DESKTOP_DEEP_LINK_URL } from "@repo/api/src/types/desktop-deep-link";
import { DesktopConnectPageShell } from "@repo/app/onboarding/components/desktop-connect-page-shell";
import {
  type DesktopDeviceSessionDetails,
  useDesktopDeviceSession,
  useDesktopDeviceSessionAction,
} from "@repo/app/onboarding/hooks/use-desktop-onboarding";
import {
  actionErrorRendersState,
  type DesktopConnectActionOutcome,
  DesktopConnectStateKind,
  deriveDesktopConnectState,
  getDesktopConnectStateCopy,
} from "@repo/app/onboarding/lib/desktop-connect-state";
import { ApiError } from "@repo/app/shared/api/api-error";
import { formatDateTimeOrFallback } from "@repo/app/shared/lib/date-utils";
import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import { toast } from "@repo/design-system/components/ui/sonner";
import { Loader2 } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";

export function DesktopConnectApproval({
  initialCode,
  requestedOrgSlug,
}: {
  initialCode: string;
  requestedOrgSlug: string;
}) {
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [submitting, setSubmitting] = useState<"approve" | "deny" | null>(null);
  const [actionOutcome, setActionOutcome] =
    useState<DesktopConnectActionOutcome>(null);

  const normalizedCode = useMemo(() => code.trim().toUpperCase(), [code]);
  const {
    data: detail,
    isLoading,
    isError,
    error,
  } = useDesktopDeviceSession(normalizedCode);
  const updateSession = useDesktopDeviceSessionAction();

  const state = deriveDesktopConnectState({
    hasCode: normalizedCode.length > 0,
    isLoading,
    detail,
    detailError: isError
      ? { status: error instanceof ApiError ? error.status : undefined }
      : null,
    actionOutcome,
  });
  const copy = getDesktopConnectStateCopy(state.kind);

  const onCodeChange = (next: string) => {
    setCode(next.toUpperCase());
    setActionOutcome(null);
  };

  const submit = (action: "approve" | "deny") => {
    if (!normalizedCode) {
      return;
    }
    setSubmitting(action);
    updateSession.mutate(
      { userCode: normalizedCode, action },
      {
        onError: (mutationError) => {
          setSubmitting(null);
          if (
            mutationError instanceof ApiError &&
            actionErrorRendersState(mutationError.status)
          ) {
            setActionOutcome({
              kind: "error",
              status: mutationError.status,
              code: mutationError.code,
            });
            return;
          }
          toast.error("Couldn't update the Desktop connection request.", {
            description: "Please try again.",
          });
        },
        onSuccess: () => {
          setSubmitting(null);
          setActionOutcome({
            kind: action === "approve" ? "approved" : "denied",
          });
        },
      }
    );
  };

  const settledByAction =
    actionOutcome?.kind === "approved" || actionOutcome?.kind === "denied";

  return (
    <DesktopConnectPageShell title={copy.title}>
      <p className="text-muted-foreground text-sm">{copy.description}</p>

      {!settledByAction && (
        <Input
          aria-label="Verification code"
          autoCapitalize="characters"
          disabled={submitting !== null}
          onChange={(event) => onCodeChange(event.target.value)}
          placeholder="Code"
          value={code}
        />
      )}

      <DesktopConnectStateBody
        detail={detail}
        onApprove={() => submit("approve")}
        onDeny={() => submit("deny")}
        requestedOrgSlug={requestedOrgSlug}
        stateKind={state.kind}
        submitting={submitting}
      />
    </DesktopConnectPageShell>
  );
}

function DesktopConnectStateBody({
  detail,
  requestedOrgSlug,
  stateKind,
  submitting,
  onApprove,
  onDeny,
}: {
  detail: DesktopDeviceSessionDetails | undefined;
  requestedOrgSlug: string;
  stateKind: DesktopConnectStateKind;
  submitting: "approve" | "deny" | null;
  onApprove: () => void;
  onDeny: () => void;
}): ReactNode {
  if (stateKind === DesktopConnectStateKind.ApprovedComplete) {
    return <DesktopConnectCompletion />;
  }

  if (stateKind === DesktopConnectStateKind.Pending && detail) {
    return (
      <DesktopConnectPending
        detail={detail}
        onApprove={onApprove}
        onDeny={onDeny}
        requestedOrgSlug={requestedOrgSlug}
        submitting={submitting}
      />
    );
  }

  return null;
}

function DesktopConnectPending({
  detail,
  requestedOrgSlug,
  submitting,
  onApprove,
  onDeny,
}: {
  detail: DesktopDeviceSessionDetails;
  requestedOrgSlug: string;
  submitting: "approve" | "deny" | null;
  onApprove: () => void;
  onDeny: () => void;
}): ReactNode {
  return (
    <>
      <dl className="grid grid-cols-[140px_1fr] gap-2 rounded-lg border p-4 text-sm">
        <DetailRow label="Application" value="Closedloop Desktop" />
        <DetailRow label="Device" value={detail.machineName} />
        <DetailRow label="Platform" value={detail.platform} />
        <DetailRow
          label="Requested"
          value={formatDateTimeOrFallback(detail.createdAt)}
        />
        <DetailRow label="Approving into" value={requestedOrgSlug} />
        <DetailRow breakAll label="Origin" value={detail.webAppOrigin} />
      </dl>

      <div className="flex justify-end gap-2">
        <Button
          disabled={submitting !== null}
          onClick={onDeny}
          variant="outline"
        >
          {submitting === "deny" && <Loader2 className="size-4 animate-spin" />}
          Deny
        </Button>
        <Button disabled={submitting !== null} onClick={onApprove}>
          {submitting === "approve" && (
            <Loader2 className="size-4 animate-spin" />
          )}
          Approve
        </Button>
      </div>
    </>
  );
}

function DesktopConnectCompletion(): ReactNode {
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border p-4 text-sm">
      <p className="text-muted-foreground">
        It's safe to close this tab. If the desktop app doesn't return
        automatically, use the button below.
      </p>
      <Button asChild variant="outline">
        <a href={DESKTOP_DEEP_LINK_URL}>Return to desktop</a>
      </Button>
    </div>
  );
}

function DetailRow({
  label,
  value,
  breakAll,
}: {
  label: string;
  value: string;
  breakAll?: boolean;
}): ReactNode {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={breakAll ? "break-all" : undefined}>{value}</dd>
    </>
  );
}
