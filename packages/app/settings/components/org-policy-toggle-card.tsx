"use client";

import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Badge } from "@repo/design-system/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/design-system/components/ui/card";
import { Label } from "@repo/design-system/components/ui/label";
import { Switch } from "@repo/design-system/components/ui/switch";
import { Loader2Icon } from "lucide-react";
import {
  ORG_POLICY_ERROR_EXPLANATION,
  ORG_POLICY_FIELD_STATE_BADGES,
  ORG_POLICY_UNAVAILABLE_EXPLANATION,
  OrgPolicyFieldState,
  type OrgPolicySaveAlert,
  type OrgPolicySaveState,
} from "../lib/org-policy-toggle-state";

export function OrgPolicyEditableCard({
  description,
  saveState,
  state,
  title,
  toggleHelpText,
  toggleId,
  toggleLabel,
  onToggle,
}: Readonly<{
  description: string;
  saveState: OrgPolicySaveState;
  state: OrgPolicyFieldState;
  title: string;
  toggleHelpText: string;
  toggleId: string;
  toggleLabel: string;
  onToggle: (nextChecked: boolean) => void;
}>) {
  const toggleDescriptionId = `${toggleId}-description`;
  const alertId = `${toggleId}-save-alert`;
  const { requested, isSaving, saveAlert } = saveState;

  const checked =
    isSaving && requested !== undefined
      ? requested
      : state === OrgPolicyFieldState.Enabled;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <Label htmlFor={toggleId}>{toggleLabel}</Label>
            <p
              className="text-muted-foreground text-sm"
              id={toggleDescriptionId}
            >
              {toggleHelpText}
            </p>
          </div>
          <Switch
            aria-describedby={
              saveAlert
                ? `${toggleDescriptionId} ${alertId}`
                : toggleDescriptionId
            }
            checked={checked}
            disabled={isSaving}
            id={toggleId}
            onCheckedChange={onToggle}
          />
        </div>
        {saveAlert ? (
          <Alert id={alertId} variant={saveAlert.variant}>
            <AlertDescription>{saveAlert.message}</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function OrgPolicyLoadingState({ title }: Readonly<{ title: string }>) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-center gap-2 text-muted-foreground text-sm">
          <Loader2Icon aria-hidden="true" className="h-4 w-4 animate-spin" />
          Loading settings…
        </div>
      </CardContent>
    </Card>
  );
}

export function OrgPolicyErrorState({
  description,
  message,
  title,
  toggleHelpText,
}: Readonly<{
  description: string;
  message: string;
  title: string;
  toggleHelpText: string;
}>) {
  const badge = ORG_POLICY_FIELD_STATE_BADGES[OrgPolicyFieldState.Unavailable];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
        {badge ? (
          <CardAction>
            <Badge variant={badge.variant}>{badge.label}</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-sm">{ORG_POLICY_ERROR_EXPLANATION}</p>
        <p className="text-muted-foreground text-sm">{toggleHelpText}</p>
        <p className="text-muted-foreground text-xs">{message}</p>
      </CardContent>
    </Card>
  );
}

export function OrgPolicyUnavailableState({
  description,
  title,
  toggleHelpText,
  saveAlert,
}: Readonly<{
  description: string;
  title: string;
  toggleHelpText: string;
  saveAlert?: OrgPolicySaveAlert | null;
}>) {
  const badge = ORG_POLICY_FIELD_STATE_BADGES[OrgPolicyFieldState.Unavailable];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
        {badge ? (
          <CardAction>
            <Badge variant={badge.variant}>{badge.label}</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-sm">{ORG_POLICY_UNAVAILABLE_EXPLANATION}</p>
        <p className="text-muted-foreground text-sm">{toggleHelpText}</p>
        {saveAlert ? (
          <Alert variant={saveAlert.variant}>
            <AlertDescription>{saveAlert.message}</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}
