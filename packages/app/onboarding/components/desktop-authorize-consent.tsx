"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ApiError } from "../../shared/api/api-error";
import { useDesktopAuthorizeMint } from "../hooks/use-desktop-authorize";
import {
  type DesktopAuthorizeParams,
  parseDesktopAuthorizeParams,
} from "../lib/desktop-authorize-params";
import {
  buildLoopbackCancelUrl,
  buildLoopbackRedirectUrl,
  redirectToDesktopLoopback,
} from "../lib/desktop-authorize-redirect";
import { clearDesktopAuthorizeRun } from "../lib/desktop-authorize-run-client";

import {
  type DesktopAuthorizeErrorCopy,
  getAuthorizeMintErrorCopy,
  getAuthorizeParamErrorCopy,
  mintFailureEndsRun,
} from "../lib/desktop-authorize-state";
import { DesktopConnectPageShell } from "./desktop-connect-page-shell";
import { DesktopHandbackPanel } from "./desktop-handback-panel";

export type DesktopAuthorizeSearchParams = Record<
  string,
  string | string[] | undefined
>;

export function DesktopAuthorizeConsent({
  searchParams,
  requestedOrgSlug,
  accountCreated = false,
}: {
  searchParams: DesktopAuthorizeSearchParams;
  requestedOrgSlug?: string;
  accountCreated?: boolean;
}): ReactNode {
  const mint = useDesktopAuthorizeMint();
  const [cancelled, setCancelled] = useState(false);
  const parsed = parseDesktopAuthorizeParams(searchParams);

  if (!parsed.ok) {
    return (
      <AuthorizeErrorCard copy={getAuthorizeParamErrorCopy(parsed.reason)} />
    );
  }
  const { params } = parsed;

  if (cancelled) {
    return (
      <DesktopConnectPageShell title="Connection cancelled">
        <p className="text-muted-foreground text-sm">
          You can close this tab and return to the desktop app.
        </p>
      </DesktopConnectPageShell>
    );
  }

  const onCancel = async () => {
    setCancelled(true);
    await clearDesktopAuthorizeRun();
    redirectToDesktopLoopback(
      buildLoopbackCancelUrl(params.redirectUri, params.state)
    );
  };

  if (mint.isSuccess) {
    return (
      <DesktopConnectPageShell title="Returning to desktop…">
        <div className="flex items-center gap-2 text-muted-foreground text-sm">
          <Loader2 className="size-4 animate-spin" />
          Handing you back to the desktop app. You can close this tab.
        </div>

        <DesktopHandbackPanel />
      </DesktopConnectPageShell>
    );
  }

  if (mint.isError) {
    const copy = getAuthorizeMintErrorCopy(mintErrorStatus(mint.error));
    return (
      <AuthorizeErrorCard
        copy={copy}
        onRetry={copy.retryable ? () => mint.reset() : undefined}
      />
    );
  }

  const onConnect = () => {
    mint.mutate(
      {
        webAppOrigin: globalThis.location.origin,
        gatewayId: params.gatewayId,
        gatewayPublicKeyPem: params.gatewayPublicKeyPem,
        codeChallenge: params.codeChallenge,
        codeChallengeMethod: params.codeChallengeMethod,
        redirectUri: params.redirectUri,
      },
      {
        onSuccess: async (result) => {
          await clearDesktopAuthorizeRun();
          redirectToDesktopLoopback(
            buildLoopbackRedirectUrl(
              params.redirectUri,
              result.code,
              params.state,
              accountCreated
            )
          );
        },
        onError: async (error) => {
          if (mintFailureEndsRun(mintErrorStatus(error))) {
            await clearDesktopAuthorizeRun();
          }
        },
      }
    );
  };

  return (
    <DesktopConnectPageShell title="Connect this device?">
      <p className="text-muted-foreground text-sm">
        Allow this device to sign in to your Closedloop workspace.
      </p>
      <DeviceDetails params={params} requestedOrgSlug={requestedOrgSlug} />
      <div className="flex justify-end gap-2">
        <Button disabled={mint.isPending} onClick={onCancel} variant="outline">
          Cancel
        </Button>
        <Button disabled={mint.isPending} onClick={onConnect}>
          {mint.isPending && <Loader2 className="size-4 animate-spin" />}
          Connect
        </Button>
      </div>
    </DesktopConnectPageShell>
  );
}

function DeviceDetails({
  params,
  requestedOrgSlug,
}: {
  params: DesktopAuthorizeParams;
  requestedOrgSlug?: string;
}): ReactNode {
  return (
    <dl className="grid grid-cols-[140px_1fr] gap-2 rounded-lg border p-4 text-sm">
      <DetailRow label="Application" value="Closedloop Desktop" />
      <DetailRow label="Device" value={params.deviceName} />
      <DetailRow label="Platform" value={params.platform} />
      {requestedOrgSlug ? (
        <DetailRow label="Workspace" value={requestedOrgSlug} />
      ) : null}
    </dl>
  );
}

function DetailRow({
  label,
  value,
}: {
  label: string;
  value: string;
}): ReactNode {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </>
  );
}

function AuthorizeErrorCard({
  copy,
  onRetry,
}: {
  copy: DesktopAuthorizeErrorCopy;
  onRetry?: () => void;
}): ReactNode {
  return (
    <DesktopConnectPageShell title={copy.title}>
      <p className="text-muted-foreground text-sm">{copy.description}</p>
      {onRetry ? (
        <div className="flex justify-end">
          <Button onClick={onRetry} variant="outline">
            Try again
          </Button>
        </div>
      ) : null}
      <DesktopHandbackPanel />
    </DesktopConnectPageShell>
  );
}

function mintErrorStatus(error: unknown): number | undefined {
  return error instanceof ApiError ? error.status : undefined;
}
