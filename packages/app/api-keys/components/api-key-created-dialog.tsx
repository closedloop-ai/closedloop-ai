"use client";

import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { Checkbox } from "@repo/design-system/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import { toast } from "@repo/design-system/components/ui/sonner";
import { CheckIcon, CopyIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { copyToClipboard } from "../../shared/lib/clipboard-utils";

const COPIED_RESET_MS = 2000;

export function ApiKeyCreatedDialog({
  plaintext,
  onDismiss,
}: Readonly<{ plaintext: string; onDismiss: () => void }>) {
  const [copied, setCopied] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const copiedResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copiedResetTimer.current !== null) {
        globalThis.clearTimeout(copiedResetTimer.current);
      }
    },
    []
  );

  const handleCopy = async () => {
    const succeeded = await copyToClipboard(plaintext);
    if (!succeeded) {
      toast.error(
        "Couldn't copy to your clipboard. Select the key and copy it."
      );
      return;
    }
    setCopied(true);
    if (copiedResetTimer.current !== null) {
      globalThis.clearTimeout(copiedResetTimer.current);
    }
    copiedResetTimer.current = globalThis.setTimeout(() => {
      copiedResetTimer.current = null;
      setCopied(false);
    }, COPIED_RESET_MS);
  };

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && acknowledged) {
          onDismiss();
        }
      }}
      open
    >
      <DialogContent showCloseButton={acknowledged}>
        <DialogHeader>
          <DialogTitle>API key created</DialogTitle>
          <DialogDescription>
            This is the only time this key is shown. We store a hash of it, so
            we cannot show it to you again.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <Alert variant="error">
            <TriangleAlertIcon aria-hidden="true" />
            <AlertDescription>
              Copy it now and store it somewhere safe. If you lose it, revoke
              the key and create a new one.
            </AlertDescription>
          </Alert>

          <div className="space-y-2">
            <Label htmlFor="created-api-key">API key</Label>
            <div className="flex gap-2">
              <Input
                className="font-mono text-sm"
                id="created-api-key"
                readOnly
                value={plaintext}
              />
              <Button
                aria-label={copied ? "Copied" : "Copy API key"}
                onClick={handleCopy}
                size="icon"
                variant="outline"
              >
                {copied ? (
                  <CheckIcon aria-hidden="true" />
                ) : (
                  <CopyIcon aria-hidden="true" />
                )}
              </Button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              checked={acknowledged}
              id="acknowledge-api-key-stored"
              onCheckedChange={(checked) => setAcknowledged(checked === true)}
            />
            <Label
              className="cursor-pointer text-sm"
              htmlFor="acknowledge-api-key-stored"
            >
              I have stored this key somewhere safe
            </Label>
          </div>
        </div>

        <DialogFooter>
          <Button disabled={!acknowledged} onClick={onDismiss}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
