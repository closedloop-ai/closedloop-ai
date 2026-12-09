"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import { CheckIcon, Loader2Icon } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";
import { isValidEmailAddress } from "../../shared/lib/email-address";

export type DesktopAvailabilityNotifyCopy = {
  explanation: string;
  emailLabel: string;
  invalidEmail: string;
  submitLabel: string;
  submittingLabel: string;
  failure: string;
  retryLabel: string;
  successTitle: string;
  successDetail: string;
};

export const DesktopAvailabilityNotifyStatus = {
  Editing: "editing",
  Invalid: "invalid",
  Submitting: "submitting",
  Failed: "failed",
  Succeeded: "succeeded",
} as const;

export type DesktopAvailabilityNotifyStatus =
  (typeof DesktopAvailabilityNotifyStatus)[keyof typeof DesktopAvailabilityNotifyStatus];

export type DesktopAvailabilityNotifyFormProps = {
  readonly copy: DesktopAvailabilityNotifyCopy;
  readonly defaultEmail?: string;
  readonly onSubmit: (email: string) => Promise<void>;
  readonly submittedEmail?: string;
};

export function DesktopAvailabilityNotifyForm({
  copy,
  defaultEmail = "",
  onSubmit,
  submittedEmail,
}: DesktopAvailabilityNotifyFormProps) {
  const fieldId = useId();
  const explanationId = `${fieldId}-explanation`;
  const messageId = `${fieldId}-message`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState(defaultEmail);
  const [status, setStatus] = useState<DesktopAvailabilityNotifyStatus>(
    DesktopAvailabilityNotifyStatus.Editing
  );

  if (
    status === DesktopAvailabilityNotifyStatus.Succeeded ||
    submittedEmail !== undefined
  ) {
    return (
      <Alert
        className="mb-3 text-left"
        data-slot="desktop-availability-notify"
        data-status={DesktopAvailabilityNotifyStatus.Succeeded}
        role="status"
        variant="success"
      >
        <CheckIcon aria-hidden="true" />
        <AlertTitle>{copy.successTitle}</AlertTitle>
        <AlertDescription>{copy.successDetail}</AlertDescription>
      </Alert>
    );
  }

  const submitting = status === DesktopAvailabilityNotifyStatus.Submitting;
  const invalid = status === DesktopAvailabilityNotifyStatus.Invalid;
  const failed = status === DesktopAvailabilityNotifyStatus.Failed;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }
    const candidate = email.trim();
    if (!isValidEmailAddress(candidate.toLowerCase())) {
      setStatus(DesktopAvailabilityNotifyStatus.Invalid);
      inputRef.current?.focus();
      return;
    }
    setStatus(DesktopAvailabilityNotifyStatus.Submitting);
    try {
      await onSubmit(candidate);
      setStatus(DesktopAvailabilityNotifyStatus.Succeeded);
    } catch {
      setStatus(DesktopAvailabilityNotifyStatus.Failed);
    }
  }

  return (
    <form
      aria-busy={submitting || undefined}
      className="mb-3 flex flex-col gap-2 text-left"
      data-slot="desktop-availability-notify"
      data-status={status}
      noValidate
      onSubmit={handleSubmit}
    >
      <p className="text-muted-foreground text-xs" id={explanationId}>
        {copy.explanation}
      </p>
      <Label htmlFor={fieldId}>{copy.emailLabel}</Label>
      <Input
        aria-describedby={`${explanationId} ${messageId}`}
        aria-invalid={invalid || undefined}
        autoComplete="email"
        id={fieldId}
        inputMode="email"
        name="email"
        onChange={(event) => {
          setEmail(event.target.value);
          if (invalid) {
            setStatus(DesktopAvailabilityNotifyStatus.Editing);
          }
        }}
        readOnly={submitting}
        ref={inputRef}
        type="email"
        value={email}
      />
      <p
        aria-live="polite"
        className="min-h-4 text-destructive text-xs"
        id={messageId}
      >
        {invalid ? copy.invalidEmail : null}
        {failed ? copy.failure : null}
      </p>
      <Button className="w-full" disabled={submitting} size="lg" type="submit">
        {submitting ? (
          <Loader2Icon aria-hidden="true" className="animate-spin" />
        ) : null}
        {submitButtonLabel(copy, status)}
      </Button>
    </form>
  );
}

function submitButtonLabel(
  copy: DesktopAvailabilityNotifyCopy,
  status: DesktopAvailabilityNotifyStatus
): string {
  if (status === DesktopAvailabilityNotifyStatus.Submitting) {
    return copy.submittingLabel;
  }
  if (status === DesktopAvailabilityNotifyStatus.Failed) {
    return copy.retryLabel;
  }
  return copy.submitLabel;
}
