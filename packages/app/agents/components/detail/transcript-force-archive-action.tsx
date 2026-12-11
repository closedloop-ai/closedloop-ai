"use client";

import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { useMutation } from "@tanstack/react-query";
import { CloudUploadIcon, Loader2Icon } from "lucide-react";
import type { ForceArchiveOversizedResult } from "../../data-source/transcript-bytes-transport";
import { useTranscriptBytesTransport } from "../../data-source/transcript-bytes-transport";

export function TranscriptForceArchiveAction({
  externalSessionId,
  fileKey,
  onArchived,
}: {
  externalSessionId: string | undefined;
  fileKey: string;
  onArchived: () => void;
}) {
  const transport = useTranscriptBytesTransport();
  const force = transport.forceArchiveOversized;

  const mutation = useMutation({
    mutationFn: async () => {
      if (!(force && externalSessionId)) {
        return { kind: "unavailable" as const };
      }
      return await force({ externalSessionId, fileKey });
    },
    onSuccess: (result) => {
      const readableNow =
        (result.kind === "uploaded" && result.caughtUp) ||
        result.kind === "noop";
      if (readableNow) {
        onArchived();
      }
    },
  });

  if (!(force && externalSessionId)) {
    return null;
  }

  const result = mutation.data;
  const forcing = mutation.isPending;

  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-3">
      <Button
        disabled={forcing}
        onClick={() => mutation.mutate()}
        size="sm"
        variant="outline"
      >
        {forcing ? (
          <Loader2Icon className="animate-spin" />
        ) : (
          <CloudUploadIcon />
        )}
        Sync this transcript anyway
      </Button>
      {forcing ? null : <ForceArchiveResultNotice result={result} />}
    </div>
  );
}

function ForceArchiveResultNotice({
  result,
}: {
  result: ForceArchiveOversizedResult | undefined;
}) {
  const hint = forceArchiveResultHint(result);
  if (!hint) {
    return null;
  }
  return (
    <Alert variant={hint.tone === "warn" ? "warning" : "default"}>
      <AlertDescription>{hint.message}</AlertDescription>
    </Alert>
  );
}

type ForceArchiveHint = { message: string; tone: "warn" | "muted" };

function forceArchiveResultHint(
  result: ForceArchiveOversizedResult | undefined
): ForceArchiveHint | null {
  if (!result) {
    return null;
  }
  switch (result.kind) {
    case "uploaded":
      return result.caughtUp
        ? null
        : {
            message:
              "Sync started. This transcript will appear here once the upload finishes.",
            tone: "muted",
          };
    case "failed":
      return {
        message: "Syncing this transcript failed. You can try again.",
        tone: "warn",
      };
    case "permanent":
      return {
        message:
          "This transcript can’t be synced. It will stay on the machine where the session ran.",
        tone: "warn",
      };
    case "unavailable":
      return {
        message:
          "History sync is currently unavailable. Try again once you’re online and syncing.",
        tone: "warn",
      };
    case "notFound":
      return {
        message: "This transcript is no longer queued for syncing.",
        tone: "muted",
      };
    default:
      return null;
  }
}
