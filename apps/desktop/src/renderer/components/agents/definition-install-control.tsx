import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@closedloop-ai/design-system/components/ui/alert-dialog";
import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import { UnifiedDiff } from "@closedloop-ai/design-system/components/ui/primitives/unified-diff";
import { toast } from "@closedloop-ai/design-system/components/ui/sonner";
import type {
  AgentComponentDetail,
  ComponentVersion,
} from "@repo/api/src/types/agent-component";
import { HARNESS_LABEL } from "@repo/api/src/utils/agent-component-reduce";
import { agentComponentKeys } from "@repo/app/agents/hooks/use-agent-components";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  AgentComponentInstallDiskState,
  type AgentComponentInstallRevision,
  type AgentComponentInstallTarget,
  isInstallableAgentComponentKind,
} from "../../../shared/agent-component-install-contract";
import {
  INSTALL_CANCEL_LABEL,
  INSTALL_LABEL,
  INSTALL_OVERWRITE_DESCRIPTION,
  INSTALL_OVERWRITE_TITLE,
  INSTALL_SUCCESS_TOAST,
  installNewFileTitle,
} from "./definition-install-copy";
import { wholeFileDiffHunk } from "./definition-install-diff";

const INSTALL_QUERY_ROOT = "agent-component-install" as const;
const FINGERPRINT_KEY = /^[0-9a-f]{64}$/;

export function DefinitionInstallControl({
  component,
  revision,
}: {
  component: AgentComponentDetail;
  revision: ComponentVersion;
}) {
  const request = installRevisionRequest(component, revision);
  const db = window.desktopApi?.db;
  const inspect = db?.inspectAgentComponentInstall;
  const write = db?.installAgentComponentRevision;
  const queryClient = useQueryClient();
  const [pendingConfirm, setPendingConfirm] =
    useState<AgentComponentInstallTarget | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const targetsKey = [
    INSTALL_QUERY_ROOT,
    request?.kind,
    request?.componentKey,
    revision.hash,
  ] as const;
  const inspectTargets = async (): Promise<AgentComponentInstallTarget[]> => {
    if (!(request && inspect)) {
      return [];
    }
    const result = await inspect(request);
    if (!result.ok) {
      throw new Error(`agent-component install inspect: ${result.reason}`);
    }
    return result.targets;
  };

  const targets = useQuery({
    queryKey: targetsKey,
    enabled: Boolean(request && inspect),
    queryFn: inspectTargets,
    retry: false,
  });

  const prepare = useMutation({
    mutationFn: async (): Promise<AgentComponentInstallTarget | null> => {
      const fresh = await queryClient.fetchQuery({
        queryKey: targetsKey,
        queryFn: inspectTargets,
        staleTime: 0,
        retry: false,
      });
      const target =
        fresh.find((candidate) => candidate.recorded) ??
        (fresh.length === 1 ? fresh[0] : undefined);
      if (target) {
        return target;
      }
      if (fresh.length === 0) {
        throw new Error("agent-component install: no available location");
      }
      return null;
    },
    onSuccess: (target) => {
      if (target) {
        setPendingConfirm(target);
      } else {
        setMenuOpen(true);
      }
    },
  });

  const install = useMutation({
    mutationFn: async (target: AgentComponentInstallTarget) => {
      if (!(request && write)) {
        throw new Error("agent-component install is unavailable");
      }
      const result = await write({
        ...request,
        targetPath: target.path,
        expectedDiskHash: target.diskHash,
      });
      if (!result.ok) {
        throw new Error(`agent-component install: ${result.reason}`);
      }
      return result;
    },
    onSuccess: () => {
      toast.success(INSTALL_SUCCESS_TOAST);
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [INSTALL_QUERY_ROOT] }),
        queryClient.invalidateQueries({
          queryKey: agentComponentKeys.details(),
        }),
      ]),
  });

  if (!(request && inspect && write)) {
    return null;
  }

  const choose = (target: AgentComponentInstallTarget) => {
    setPendingConfirm(target);
  };

  const available = targets.data ?? [];
  const recorded = available.find((target) => target.recorded);
  const busy = targets.isPending || prepare.isPending || install.isPending;

  return (
    <>
      {recorded || available.length <= 1 ? (
        <Button
          disabled={busy}
          onClick={() => prepare.mutate()}
          size="sm"
          variant="outline"
        >
          {INSTALL_LABEL}
        </Button>
      ) : (
        <DropdownMenu onOpenChange={setMenuOpen} open={menuOpen}>
          <DropdownMenuTrigger asChild>
            <Button disabled={busy} size="sm" variant="outline">
              {INSTALL_LABEL}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {available.map((target) => (
              <DropdownMenuItem
                className="flex flex-col items-start gap-0.5"
                key={target.path}
                onSelect={() => choose(target)}
              >
                <span>{locationLabel(target)}</span>
                <span className="text-muted-foreground text-xs">
                  {target.path}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <AlertDialog
        onOpenChange={(open) => {
          if (!open) {
            setPendingConfirm(null);
          }
        }}
        open={pendingConfirm !== null}
      >
        <AlertDialogContent className="sm:max-w-2xl">
          {pendingConfirm ? (
            <InstallConfirmBody
              content={request.content}
              target={pendingConfirm}
            />
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>{INSTALL_CANCEL_LABEL}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingConfirm) {
                  install.mutate(pendingConfirm);
                }
              }}
            >
              {INSTALL_LABEL}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function InstallConfirmBody({
  target,
  content,
}: {
  target: AgentComponentInstallTarget;
  content: string;
}) {
  const overwrite = target.disk === AgentComponentInstallDiskState.Differs;
  const hunk =
    overwrite && target.diskContent !== undefined
      ? wholeFileDiffHunk(target.diskContent, content)
      : null;
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle className="break-all">
          {overwrite
            ? INSTALL_OVERWRITE_TITLE
            : installNewFileTitle(target.path)}
        </AlertDialogTitle>
        {overwrite ? (
          <AlertDialogDescription>
            {INSTALL_OVERWRITE_DESCRIPTION}
          </AlertDialogDescription>
        ) : null}
      </AlertDialogHeader>
      {overwrite ? (
        <p className="break-all font-mono text-muted-foreground text-xs">
          {target.path}
        </p>
      ) : null}
      {hunk ? (
        <UnifiedDiff hunks={[hunk]} />
      ) : (
        <pre className="scrollbar-overlay max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-4 text-sm leading-relaxed">
          {content}
        </pre>
      )}
    </>
  );
}

function locationLabel(target: AgentComponentInstallTarget): string {
  const parts = [target.scope, target.harness && HARNESS_LABEL[target.harness]];
  return parts.filter(Boolean).join(" · ");
}

function installRevisionRequest(
  component: AgentComponentDetail,
  revision: ComponentVersion
): AgentComponentInstallRevision | null {
  if (!isInstallableAgentComponentKind(component.kind)) {
    return null;
  }
  if (typeof revision.content !== "string" || revision.content.length === 0) {
    return null;
  }
  const separator = component.slug.indexOf("::");
  const slugKey = separator === -1 ? null : component.slug.slice(separator + 2);
  const componentKey =
    component.analyticsKey ??
    (slugKey && !FINGERPRINT_KEY.test(slugKey) ? slugKey : component.name);
  return {
    kind: component.kind,
    componentKey,
    ...(component.harness ? { harness: component.harness } : {}),
    content: revision.content,
    hash: revision.hash,
  };
}
