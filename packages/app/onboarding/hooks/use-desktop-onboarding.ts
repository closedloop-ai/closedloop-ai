"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import type { DesktopDeviceSessionDetails } from "../types";

export type { DesktopDeviceSessionDetails } from "../types";

type DesktopDeviceSessionActionInput = {
  userCode: string;
  action: "approve" | "deny";
};

export type DesktopDeviceSessionActionResult = {
  status: string;
  machineName: string;
  platform: string;
  webAppOrigin: string;
};

export const desktopOnboardingKeys = {
  all: ["desktop-onboarding"] as const,
  session: (code: string) =>
    [...desktopOnboardingKeys.all, "session", code] as const,
};

export function useDesktopDeviceSession(userCode: string) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: desktopOnboardingKeys.session(userCode),
    queryFn: () =>
      apiClient.getRaw<DesktopDeviceSessionDetails>(
        `/desktop/device-onboarding/session?code=${encodeURIComponent(
          userCode
        )}`
      ),
    enabled: userCode.length > 0,
    retry: 0,
  });
}

export function useDesktopDeviceSessionAction() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ userCode, action }: DesktopDeviceSessionActionInput) =>
      apiClient.postRaw<DesktopDeviceSessionActionResult>(
        "/desktop/device-onboarding/approve",
        { userCode, action }
      ),
    meta: { suppressDefaultErrorToast: true },
    onSuccess: (_result, variables) => {
      queryClient.invalidateQueries({
        queryKey: desktopOnboardingKeys.session(variables.userCode),
      });
    },
    retry: 0,
  });
}
