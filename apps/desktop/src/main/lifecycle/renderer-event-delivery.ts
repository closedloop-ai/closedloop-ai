import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import { rendererRouteOpenDecision } from "./renderer-window-session-state.js";

export type RendererDelivery = {
  channel: string;
  args: unknown[];
};

const RENDERER_EVENT_POLICY = {
  [DesktopRendererEventChannel.AuthStateChanged]: "drop",
  [DesktopRendererEventChannel.DbChanged]: "drop",
  [DesktopRendererEventChannel.DbReady]: "drop",
  [DesktopRendererEventChannel.FlagsChanged]: "drop",
  [DesktopRendererEventChannel.NavigateTab]: "last-wins",
  [DesktopRendererEventChannel.OnboardingStateChanged]: "drop",
  [DesktopRendererEventChannel.Realtime]: "drop",
  [DesktopRendererEventChannel.ShowOnboardingPopup]: "drop",
  [DesktopRendererEventChannel.SyncConsentChanged]: "drop",
  [DesktopRendererEventChannel.UpdateAvailable]: "drop",
  [DesktopRendererEventChannel.UpdateStatus]: "drop",
} satisfies Record<DesktopRendererEventChannel, "last-wins" | "drop">;

export class RendererEventDelivery {
  private ready = false;
  private readonly pending = new Map<string, unknown[]>();

  startGeneration(): void {
    this.ready = false;
  }

  clearPendingIntent(channel: string): void {
    if (rendererEventPolicy(channel) === "last-wins") {
      this.pending.delete(channel);
    }
  }

  record(channel: string, args: unknown[]): RendererDelivery | null {
    const policy = rendererEventPolicy(channel);
    if (policy === "last-wins") {
      this.pending.set(channel, args);
      if (!this.ready) {
        return null;
      }
      this.pending.delete(channel);
      return { channel, args };
    }
    return this.ready ? { channel, args } : null;
  }

  deliveryFailed(delivery: RendererDelivery): void {
    if (rendererEventPolicy(delivery.channel) === "last-wins") {
      this.pending.set(delivery.channel, delivery.args);
    }
  }

  markReady(): RendererDelivery[] | null {
    if (this.ready) {
      return null;
    }
    this.ready = true;
    const deliveries = [...this.pending.entries()].map(([channel, args]) => ({
      channel,
      args,
    }));
    this.pending.clear();
    return deliveries;
  }

  dispose(): void {
    this.ready = false;
    this.pending.clear();
  }
}

export function attemptRendererDelivery(
  owner: RendererEventDelivery,
  delivery: RendererDelivery,
  send: (delivery: RendererDelivery) => boolean
): boolean {
  const sent = send(delivery);
  if (!sent) {
    owner.deliveryFailed(delivery);
  }
  return sent;
}

export function prepareRendererRouteOpen(
  owner: RendererEventDelivery,
  hasLiveWindow: boolean,
  route: string
): { initialHash: string | null; queuedRoute: string | null } {
  const decision = rendererRouteOpenDecision(hasLiveWindow, route);
  if (decision.initialHash !== null) {
    owner.clearPendingIntent(DesktopRendererEventChannel.NavigateTab);
  }
  return decision;
}

export function completeRendererNavigationReady(
  owner: RendererEventDelivery,
  deliver: (delivery: RendererDelivery) => void,
  republishOwnerState: () => void
): void {
  const deliveries = owner.markReady();
  if (deliveries) {
    for (const delivery of deliveries) {
      deliver(delivery);
    }
  }
  republishOwnerState();
}

function rendererEventPolicy(channel: string): "last-wins" | "drop" {
  if (!Object.hasOwn(RENDERER_EVENT_POLICY, channel)) {
    return "drop";
  }
  return RENDERER_EVENT_POLICY[channel as DesktopRendererEventChannel];
}
