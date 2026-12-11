import type { GatewayProfileRowData } from "./gateway-profile-row";

export type GatewayProfileFormState = {
  name: string;
  apiOrigin: string;
  webAppOrigin: string;
  apiKey: string;
  sandboxBaseDirectory: string;
};

export type ProfileActionError = { id: string; message: string } | null;

export function getProfileFormState(
  profile: Partial<GatewayProfileRowData> | null | undefined,
  settings: Record<string, unknown> | null
): GatewayProfileFormState {
  return {
    name: profile?.name ?? "",
    apiOrigin: profile?.apiOrigin ?? ((settings?.apiOrigin as string) || ""),
    webAppOrigin:
      profile?.webAppOrigin ?? ((settings?.webAppOrigin as string) || ""),
    apiKey: "",
    sandboxBaseDirectory: profile?.sandboxBaseDirectory ?? "",
  };
}

export function isProfileFormComplete(form: GatewayProfileFormState): boolean {
  return (
    form.name.trim().length > 0 &&
    form.apiOrigin.trim().length > 0 &&
    form.webAppOrigin.trim().length > 0
  );
}
