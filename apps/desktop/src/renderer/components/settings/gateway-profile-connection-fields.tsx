import { Input } from "@closedloop-ai/design-system/components/ui/input";
import { Label } from "@closedloop-ai/design-system/components/ui/label";
import { type KeyboardEvent, useId } from "react";
import type { GatewayProfileFormState } from "./gateway-profile-form";
import { ProfileSandboxField } from "./gateway-profile-sandbox-field";

export function ProfileConnectionFields({
  form,
  onChange,
  onEnter,
  tokenPlaceholder,
  autoFocusName,
  globalSandbox,
  onSandboxValidityChange,
}: {
  form: GatewayProfileFormState;
  onChange: (patch: Partial<GatewayProfileFormState>) => void;
  onEnter?: () => void;
  tokenPlaceholder: string;
  autoFocusName?: boolean;
  globalSandbox: string;
  onSandboxValidityChange?: (invalid: boolean) => void;
}) {
  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      onEnter?.();
    }
  };
  const fieldIdPrefix = useId();
  const profileNameId = `${fieldIdPrefix}-name`;
  const authenticationTokenId = `${fieldIdPrefix}-authentication-token`;
  const apiUriId = `${fieldIdPrefix}-api-uri`;
  const appUriId = `${fieldIdPrefix}-app-uri`;

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1">
        <Label className="text-xs" htmlFor={profileNameId}>
          Profile Name
        </Label>
        <Input
          autoFocus={autoFocusName}
          id={profileNameId}
          onChange={(e) => onChange({ name: e.target.value })}
          onKeyDown={handleKeyDown}
          placeholder="e.g. Production"
          type="text"
          value={form.name}
        />
      </div>
      <div className="space-y-1">
        <Label className="text-xs" htmlFor={authenticationTokenId}>
          Authentication Token
        </Label>
        <Input
          autoComplete="off"
          className="font-mono text-xs"
          id={authenticationTokenId}
          onChange={(e) => onChange({ apiKey: e.target.value })}
          onKeyDown={handleKeyDown}
          placeholder={tokenPlaceholder}
          type="password"
          value={form.apiKey}
        />
      </div>
      <div className="space-y-1">
        <Label className="text-xs" htmlFor={apiUriId}>
          API URI
        </Label>
        <Input
          className="font-mono text-xs"
          id={apiUriId}
          onChange={(e) => onChange({ apiOrigin: e.target.value })}
          onKeyDown={handleKeyDown}
          placeholder="https://api.closedloop.ai"
          type="text"
          value={form.apiOrigin}
        />
      </div>
      <div className="space-y-1">
        <Label className="text-xs" htmlFor={appUriId}>
          App URI
        </Label>
        <Input
          className="font-mono text-xs"
          id={appUriId}
          onChange={(e) => onChange({ webAppOrigin: e.target.value })}
          onKeyDown={handleKeyDown}
          placeholder="https://app.closedloop.ai"
          type="text"
          value={form.webAppOrigin}
        />
      </div>
      <ProfileSandboxField
        globalSandbox={globalSandbox}
        onChange={(value) => onChange({ sandboxBaseDirectory: value })}
        onEnter={onEnter}
        onValidityChange={onSandboxValidityChange}
        value={form.sandboxBaseDirectory}
      />
    </div>
  );
}
