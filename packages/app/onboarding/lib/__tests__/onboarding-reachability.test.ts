import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events";
import {
  ONBOARDING_STATE_VERSION,
  OnboardingRestoreOutcome,
  restoreOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  type OnboardingContext,
  OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
  OrganizationMembership,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import {
  isReachableOnboardingState,
  ONBOARDING_HISTORY_ROOTS,
  PHASE_EDGES,
} from "@repo/api/src/types/onboarding-reachability";
import { describe, expect, it } from "vitest";
import { transitionOnboarding } from "../onboarding-transitions";

const ALL_PHASES: readonly OnboardingPhase[] = Object.values(OnboardingPhase);

const ACTIVE_ORGANIZATION_BY_MEMBERSHIP: Record<
  OrganizationMembership,
  readonly KnownFlag[]
> = {
  [OrganizationMembership.FirstUser]: [
    KnownFlag.Yes,
    KnownFlag.No,
    KnownFlag.Unknown,
  ],
  [OrganizationMembership.ExistingMember]: [KnownFlag.Yes, KnownFlag.Unknown],
};

function everyContext(): readonly OnboardingContext[] {
  const contexts: OnboardingContext[] = [];
  for (const host of Object.values(OnboardingHost)) {
    for (const membership of Object.values(OrganizationMembership)) {
      for (const accountStatus of Object.values(AccountStatus)) {
        for (const accountProvider of [
          ...Object.values(AccountProvider),
          null,
        ]) {
          for (const githubConnected of [true, false]) {
            for (const desktopAppDownloaded of [true, false]) {
              for (const organizationHasSyncedSessionData of Object.values(
                KnownFlag
              )) {
                for (const teamInvited of [true, false]) {
                  for (const analysisStarted of [true, false]) {
                    for (const tourCompleted of [true, false]) {
                      for (const syncConsentRecorded of Object.values(
                        KnownFlag
                      )) {
                        for (const organizationActive of ACTIVE_ORGANIZATION_BY_MEMBERSHIP[
                          membership
                        ]) {
                          contexts.push({
                            host,
                            membership,
                            accountStatus,
                            accountProvider,
                            githubConnected,
                            desktopAppDownloaded,
                            organizationHasSyncedSessionData,
                            teamInvited,
                            analysisStarted,
                            tourCompleted,
                            syncConsentRecorded,
                            organizationActive,
                          });
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return contexts;
}

function everyEvent(): readonly OnboardingEventInput[] {
  const events: OnboardingEventInput[] = [];
  for (const type of Object.values(OnboardingEvent)) {
    if (type === OnboardingEvent.AccountEstablished) {
      for (const provider of Object.values(AccountProvider)) {
        events.push({ type, provider });
      }
    } else if (type === OnboardingEvent.ResumePendingStep) {
      for (const step of Object.values(PendingOnboardingStep)) {
        events.push({ type, step });
      }
    } else {
      events.push({ type });
    }
  }
  return events;
}

const CONTEXTS = everyContext();
const EVENTS = everyEvent();

function stateKey(state: OnboardingMachineState): string {
  return [
    state.phase,
    state.history.join(","),
    state.accountProvider,
    state.resuming,
    state.organizationEstablished,
  ].join("|");
}

describe("the reachability graph matches the machine", () => {
  it("derives every edge and root the machine can take", () => {
    const edges = new Map<OnboardingPhase, Set<OnboardingPhase>>(
      ALL_PHASES.map((phase) => [phase, new Set<OnboardingPhase>()])
    );
    const roots = new Set<OnboardingPhase>([
      createInitialOnboardingState().phase,
    ]);

    for (const phase of ALL_PHASES) {
      for (const resuming of [true, false]) {
        for (const organizationEstablished of [true, false]) {
          const from: OnboardingMachineState = {
            phase,
            history: [],
            accountProvider: null,
            resuming,
            organizationEstablished,
          };
          for (const event of EVENTS) {
            for (const context of CONTEXTS) {
              const result = transitionOnboarding(from, event, context);
              if (result.status !== "moved") {
                continue;
              }
              const { history, phase: destination } = result.state;
              if (history.length === 1 && history[0] === phase) {
                edges.get(phase)?.add(destination);
                continue;
              }
              if (history.length === 0) {
                continue;
              }
              const head = history[0];
              if (head !== undefined) {
                roots.add(head);
              }
              let previous = head;
              for (const step of history.slice(1)) {
                if (previous !== undefined) {
                  edges.get(previous)?.add(step);
                }
                previous = step;
              }
              if (previous !== undefined) {
                edges.get(previous)?.add(destination);
              }
            }
          }
        }
      }
    }

    const derived: Record<string, readonly OnboardingPhase[]> = {};
    for (const [phase, destinations] of edges) {
      derived[phase] = [...destinations].sort();
    }
    const written: Record<string, readonly OnboardingPhase[]> = {};
    for (const phase of ALL_PHASES) {
      written[phase] = [...PHASE_EDGES[phase]].sort();
    }

    expect(derived).toEqual(written);
    expect([...roots].sort()).toEqual([...ONBOARDING_HISTORY_ROOTS].sort());
  }, 120_000);

  it("accepts every state a real walk of the machine can reach", () => {
    const maxHistory = 7;
    const seen = new Set<string>();
    const initial = createInitialOnboardingState();
    const queue: OnboardingMachineState[] = [initial];
    seen.add(stateKey(initial));
    const rejected: string[] = [];

    while (queue.length > 0) {
      const state = queue.pop();
      if (!state) {
        break;
      }
      if (!isReachableOnboardingState(state)) {
        rejected.push(stateKey(state));
      }
      if (state.history.length >= maxHistory) {
        continue;
      }
      for (const event of EVENTS) {
        for (const next of movedStates(state, event)) {
          const key = stateKey(next);
          if (!seen.has(key)) {
            seen.add(key);
            queue.push(next);
          }
        }
      }
    }

    expect(rejected).toEqual([]);
    expect(seen.size).toBeGreaterThan(100);
  }, 570_000);

  it("moves to the same states grouping contexts as trying each one", () => {
    const sampled: readonly [OnboardingMachineState, OnboardingEventInput][] = [
      [createInitialOnboardingState(), { type: OnboardingEvent.Start }],
      [
        {
          phase: OnboardingPhase.InviteTeam,
          history: [OnboardingPhase.ChooseOrganization],
          accountProvider: null,
          resuming: false,
          organizationEstablished: true,
        },
        { type: OnboardingEvent.SendInvitations },
      ],
      [
        {
          phase: OnboardingPhase.DashboardAvailable,
          history: [OnboardingPhase.InviteTeam],
          accountProvider: null,
          resuming: false,
          organizationEstablished: true,
        },
        { type: OnboardingEvent.DashboardEntered },
      ],
      [
        {
          phase: OnboardingPhase.Ready,
          history: [OnboardingPhase.DashboardTour],
          accountProvider: null,
          resuming: false,
          organizationEstablished: true,
        },
        {
          type: OnboardingEvent.ResumePendingStep,
          step: PendingOnboardingStep.ConnectGitHub,
        },
      ],
    ];
    for (const [state, event] of sampled) {
      const perContext = new Set<string>();
      for (const context of CONTEXTS) {
        const result = transitionOnboarding(state, event, context);
        if (result.status === "moved") {
          perContext.add(stateKey(result.state));
        }
      }
      expect(new Set(movedStates(state, event).map(stateKey))).toEqual(
        perContext
      );
    }
  });
});

describe("impossible but well-typed states", () => {
  it("rejects a non-blocking phase reached with no history at all", () => {
    for (const phase of [
      OnboardingPhase.Ready,
      OnboardingPhase.DashboardTour,
    ]) {
      for (const resuming of [true, false]) {
        expect(
          isReachableOnboardingState({
            phase,
            history: [],
            accountProvider: null,
            resuming,
            organizationEstablished: false,
          })
        ).toBe(false);
      }
    }
  });

  it("rejects a history that skips an edge the machine has no route for", () => {
    expect(
      isReachableOnboardingState({
        phase: OnboardingPhase.ConnectGitHub,
        history: [OnboardingPhase.Welcome, OnboardingPhase.Account],
        accountProvider: null,
        resuming: false,
        organizationEstablished: false,
      })
    ).toBe(false);
  });

  it("rejects a history rooted at a phase no run can start from", () => {
    expect(
      isReachableOnboardingState({
        phase: OnboardingPhase.Ready,
        history: [OnboardingPhase.DashboardTour],
        accountProvider: null,
        resuming: false,
        organizationEstablished: false,
      })
    ).toBe(false);
  });

  it("rejects resuming outside a resumed step", () => {
    expect(
      isReachableOnboardingState({
        phase: OnboardingPhase.DashboardTour,
        history: [OnboardingPhase.DashboardAvailable],
        accountProvider: null,
        resuming: true,
        organizationEstablished: true,
      })
    ).toBe(false);
    expect(
      isReachableOnboardingState({
        phase: OnboardingPhase.Account,
        history: [OnboardingPhase.Welcome, OnboardingPhase.SessionDiscovery],
        accountProvider: null,
        resuming: true,
        organizationEstablished: false,
      })
    ).toBe(false);
  });

  it("refuses a Desktop chain whose move is in neither edge table", () => {
    expect(
      restoreOnboardingState(
        storedDesktopRun(OnboardingPhase.InviteTeam, [
          OnboardingPhase.Welcome,
          OnboardingPhase.SessionDiscovery,
          OnboardingPhase.Account,
          OnboardingPhase.ConnectGitHub,
        ]),
        OnboardingHost.Desktop
      ).outcome
    ).toBe(OnboardingRestoreOutcome.UnreachableState);
  });

  it("accepts the genuine resumed-step state", () => {
    expect(
      isReachableOnboardingState({
        phase: OnboardingPhase.Account,
        history: [OnboardingPhase.DashboardAvailable],
        accountProvider: null,
        resuming: true,
        organizationEstablished: false,
      })
    ).toBe(true);
  });
});

describe("the ISS-10890 Desktop order", () => {
  it("restores a run paused at the sync step after the organization step", () => {
    expect(
      restoreOnboardingState(
        storedDesktopRun(OnboardingPhase.SyncPolicy, [
          OnboardingPhase.Welcome,
          OnboardingPhase.SessionDiscovery,
          OnboardingPhase.Account,
          OnboardingPhase.CreateOrganization,
        ]),
        OnboardingHost.Desktop
      ).outcome
    ).toBe(OnboardingRestoreOutcome.Restored);
  });

  it("restores a finished run at Ready", () => {
    expect(
      restoreOnboardingState(
        storedDesktopRun(OnboardingPhase.Ready, [
          OnboardingPhase.Welcome,
          OnboardingPhase.SessionDiscovery,
          OnboardingPhase.Account,
          OnboardingPhase.ChooseOrganization,
          OnboardingPhase.SyncPolicy,
          OnboardingPhase.InviteTeam,
          OnboardingPhase.DashboardAvailable,
          OnboardingPhase.DashboardTour,
        ]),
        OnboardingHost.Desktop
      ).outcome
    ).toBe(OnboardingRestoreOutcome.Restored);
  });
});

describe("the ISS-10624 Desktop order, from builds already installed", () => {
  it("restores a run paused at the sync step right after Welcome", () => {
    expect(
      restoreOnboardingState(
        storedDesktopRun(OnboardingPhase.SyncPolicy, [OnboardingPhase.Welcome]),
        OnboardingHost.Desktop
      ).outcome
    ).toBe(OnboardingRestoreOutcome.Restored);
  });

  it("restores a run paused at the organization step", () => {
    expect(
      restoreOnboardingState(
        storedDesktopRun(OnboardingPhase.CreateOrganization, [
          OnboardingPhase.Welcome,
          OnboardingPhase.SyncPolicy,
          OnboardingPhase.SessionDiscovery,
          OnboardingPhase.Account,
        ]),
        OnboardingHost.Desktop
      ).outcome
    ).toBe(OnboardingRestoreOutcome.Restored);
  });

  it("restores a finished run at Ready", () => {
    expect(
      restoreOnboardingState(
        storedDesktopRun(OnboardingPhase.Ready, [
          OnboardingPhase.Welcome,
          OnboardingPhase.SyncPolicy,
          OnboardingPhase.SessionDiscovery,
          OnboardingPhase.Account,
          OnboardingPhase.CreateOrganization,
          OnboardingPhase.InviteTeam,
          OnboardingPhase.DashboardAvailable,
          OnboardingPhase.DashboardTour,
        ]),
        OnboardingHost.Desktop
      ).outcome
    ).toBe(OnboardingRestoreOutcome.Restored);
  });
});

function storedDesktopRun(
  phase: OnboardingPhase,
  history: readonly OnboardingPhase[]
) {
  return {
    version: ONBOARDING_STATE_VERSION,
    phase,
    history,
    accountProvider: null,
    resuming: false,
    organizationEstablished: true,
  };
}

function movedStates(
  state: OnboardingMachineState,
  event: OnboardingEventInput
): OnboardingMachineState[] {
  const moved: OnboardingMachineState[] = [];
  const groups: ContextGroup[] = [{ members: CONTEXTS, fixed: new Set() }];
  for (let group = groups.pop(); group; group = groups.pop()) {
    const [representative] = group.members;
    if (!representative) {
      continue;
    }
    const { result, read } = transitionReading(state, event, representative);
    const fixed = group.fixed;
    const unfixed = [...read].find((field) => !fixed.has(field));
    if (unfixed === undefined) {
      if (result.status === "moved") {
        moved.push(result.state);
      }
      continue;
    }
    const byValue = new Map<unknown, OnboardingContext[]>();
    for (const member of group.members) {
      const value: unknown = Reflect.get(member, unfixed);
      const members = byValue.get(value);
      if (members) {
        members.push(member);
      } else {
        byValue.set(value, [member]);
      }
    }
    const nextFixed = new Set([...fixed, unfixed]);
    for (const members of byValue.values()) {
      groups.push({ members, fixed: nextFixed });
    }
  }
  return moved;
}

type ContextGroup = {
  members: readonly OnboardingContext[];
  fixed: ReadonlySet<PropertyKey>;
};

function transitionReading(
  state: OnboardingMachineState,
  event: OnboardingEventInput,
  context: OnboardingContext
): {
  result: ReturnType<typeof transitionOnboarding>;
  read: ReadonlySet<PropertyKey>;
} {
  const read = new Set<PropertyKey>();
  const tracked = new Proxy(context, {
    get(target, field, receiver) {
      read.add(field);
      return Reflect.get(target, field, receiver);
    },
    has(target, field) {
      read.add(field);
      return Reflect.has(target, field);
    },
    getOwnPropertyDescriptor(target, field) {
      read.add(field);
      return Reflect.getOwnPropertyDescriptor(target, field);
    },
    ownKeys(target) {
      const keys = Reflect.ownKeys(target);
      for (const key of keys) {
        read.add(key);
      }
      return keys;
    },
  });
  return { result: transitionOnboarding(state, event, tracked), read };
}
