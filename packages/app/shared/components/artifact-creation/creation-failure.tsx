"use client";

import { ApiError, getFriendlyError } from "@repo/app/shared/api/api-error";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { AlertCircleIcon } from "lucide-react";

export type CreateFailureAccount = {
  title?: string;
  description: string;
  remediation?: readonly string[];
};

export function describeCreateTimeout(
  error: Error
): (CreateFailureAccount & { title: string }) | null {
  if (!(error instanceof ApiError && error.isTimeout())) {
    return null;
  }
  const friendly = getFriendlyError(error);
  return {
    title: friendly.title,
    description: friendly.description,
    remediation: friendly.remediation,
  };
}

export function CreationFailureAlert({
  failure,
  id,
}: Readonly<{ failure: CreateFailureAccount; id: string }>) {
  return (
    <Alert id={id} variant="error">
      <AlertCircleIcon />
      {failure.title ? <AlertTitle>{failure.title}</AlertTitle> : null}
      <AlertDescription>
        {failure.description}
        {failure.remediation && failure.remediation.length > 0 ? (
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {failure.remediation.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ul>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
