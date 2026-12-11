import { ONBOARDING_LOCAL_STATE_CHANNEL } from "../shared/onboarding-local-state-contract.js";

type IpcInvokeLike = {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
};

export function createOnboardingLocalStateDesktopApi(
  ipcRendererLike: IpcInvokeLike
) {
  return {
    getOnboardingLocalState: (payload?: { attemptId?: string }) =>
      ipcRendererLike.invoke(ONBOARDING_LOCAL_STATE_CHANNEL, payload),
  };
}
