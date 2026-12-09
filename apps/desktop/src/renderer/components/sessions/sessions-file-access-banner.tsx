import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@closedloop-ai/design-system/components/ui/alert";
import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { Lock } from "lucide-react";
import { type ReactNode, useCallback, useState } from "react";
import { useFileAccessBlocks } from "../../hooks/use-file-access-blocks";

export function SessionsFileAccessBanner(): ReactNode {
  const blocks = useFileAccessBlocks(true);
  const [reloading, setReloading] = useState(false);
  const canReload =
    typeof window.desktopApi?.reimportAgentSessions === "function";

  const handleReload = useCallback(() => {
    const reimport = window.desktopApi?.reimportAgentSessions;
    if (!reimport) {
      return;
    }
    setReloading(true);
    reimport()
      .catch(() => undefined)
      .finally(() => setReloading(false));
  }, []);

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className="shrink-0 border-b px-4 py-3">
      <Alert variant="warning">
        <Lock aria-hidden="true" />
        <AlertTitle>Waiting on file access</AlertTitle>
        <AlertDescription>
          <p>
            Closedloop cannot read your agent history because macOS is blocking
            access. Allow it in System Settings → Privacy &amp; Security, then{" "}
            {canReload ? "reload" : "restart Closedloop"}.
          </p>
          <ul className="font-mono text-xs">
            {blocks.map((block) => (
              <li key={`${block.harness}:${block.path}`}>{block.path}</li>
            ))}
          </ul>
          {canReload ? (
            <Button
              className="mt-1"
              disabled={reloading}
              onClick={handleReload}
              size="sm"
              type="button"
              variant="outline"
            >
              {reloading ? "Reloading…" : "Reload"}
            </Button>
          ) : null}
        </AlertDescription>
      </Alert>
    </div>
  );
}
