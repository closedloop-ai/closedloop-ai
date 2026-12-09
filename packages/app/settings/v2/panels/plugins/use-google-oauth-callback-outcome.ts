"use client";

import {
  GOOGLE_OAUTH_CALLBACK_MESSAGE_PARAM,
  GOOGLE_OAUTH_CALLBACK_PARAM,
  GoogleOAuthCallbackOutcome,
} from "@repo/api/src/types/integration-connect-routes";
import {
  SETTINGS_PANEL_PARAM,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import { toast } from "@repo/design-system/components/ui/sonner";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useEffect } from "react";

export function useGoogleOAuthCallbackOutcome(): void {
  const searchParams = useSearchParamsValue();
  const outcome = searchParams.get(GOOGLE_OAUTH_CALLBACK_PARAM);

  useEffect(() => {
    if (!outcome) {
      return;
    }
    if (outcome === GoogleOAuthCallbackOutcome.Success) {
      toast.success("Google Drive connected successfully");
    } else if (outcome === GoogleOAuthCallbackOutcome.Error) {
      toast.error("Failed to connect Google Drive");
    }

    const url = new URL(globalThis.location.href);
    url.searchParams.delete(GOOGLE_OAUTH_CALLBACK_PARAM);
    url.searchParams.delete(GOOGLE_OAUTH_CALLBACK_MESSAGE_PARAM);
    url.searchParams.delete(SETTINGS_TAB_PARAM);
    url.searchParams.set(SETTINGS_PANEL_PARAM, SettingsPanelId.Plugins);
    globalThis.history.replaceState(
      globalThis.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`
    );
  }, [outcome]);
}

const SETTINGS_TAB_PARAM = "tab";
