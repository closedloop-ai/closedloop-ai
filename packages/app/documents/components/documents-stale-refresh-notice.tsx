"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { TriangleAlertIcon } from "lucide-react";

export type DocumentsStaleRefreshNoticeProps = {
  onRetry: () => void;
  noun?: "documents" | "issues";
};

export function DocumentsStaleRefreshNotice({
  onRetry,
  noun = "documents",
}: Readonly<DocumentsStaleRefreshNoticeProps>) {
  return (
    <div className="px-4 pt-4 pb-3">
      <Alert aria-live="polite" role="status" variant="warning">
        <TriangleAlertIcon />
        <AlertTitle>Showing your last loaded {noun}</AlertTitle>
        <AlertDescription className="flex flex-col items-start gap-3">
          <span>We couldn't refresh them just now.</span>
          <Button onClick={onRetry} size="sm" variant="outline">
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    </div>
  );
}
