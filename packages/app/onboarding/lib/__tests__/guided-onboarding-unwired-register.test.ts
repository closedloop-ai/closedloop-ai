import type { User } from "@repo/api/src/types/user";
import { ApproverRole } from "@repo/api/src/types/user";
import { describe, expect, it } from "vitest";
import {
  OnboardingAnalysisEstimateStatus,
  type OnboardingOrganizationMembers,
  type OnboardingSessionDiscovery,
} from "../../components/guided-onboarding-data";
import { UNWIRED_GUIDED_ONBOARDING_DATA } from "../guided-onboarding-fixtures";
import { foldOnboardingOrganizationMembers } from "../onboarding-organization-members";
import {
  foldOnboardingSessionDiscovery,
  OnboardingEnumerationQuality,
} from "../onboarding-session-discovery";

const SIGNER_ID = "user-signer";
const TEAMMATE_ID = "user-teammate";
const HARNESS = "claude";
const FOUND_SESSIONS = 41;
const ANALYZED_SESSIONS = 17;
const LOG_BYTES = 1_234_567;
const REMAINING_MINUTES = 9;

const PRODUCER_BACKED_FIELDS = [
  "discovery.estimate",
  "discovery.logBytes",
  "discovery.sessionsFound",
  "discovery.sources",
  "members.count",
  "members.preview",
] as const;

type ProducerBackedField = (typeof PRODUCER_BACKED_FIELDS)[number];

describe("unwired-data register, under-report guard", () => {
  it("does not name a field whose production producer already yields a value", () => {
    for (const field of PRODUCER_BACKED_FIELDS) {
      expect(FIELD_PRODUCERS[field](), `${field} producer`).toBeDefined();
      expect(
        Object.hasOwn(UNWIRED_GUIDED_ONBOARDING_DATA, field),
        `${field} is wired, so the register must not name it`
      ).toBe(false);
    }
  });

  it("still names the halves no producer feeds", () => {
    expect(Object.keys(UNWIRED_GUIDED_ONBOARDING_DATA).sort()).toEqual([
      "joinableOrganization.name",
      "organizationName",
    ]);
  });
});

const FIELD_PRODUCERS: Record<ProducerBackedField, () => unknown> = {
  "discovery.estimate": () => {
    const estimate = measuredDiscovery()?.estimate;
    return estimate?.status === OnboardingAnalysisEstimateStatus.Measured
      ? estimate.remainingMinutes
      : undefined;
  },
  "discovery.logBytes": () => measuredDiscovery()?.logBytes,
  "discovery.sessionsFound": () => measuredDiscovery()?.sessionsFound,
  "discovery.sources": () => measuredDiscovery()?.sources,
  "members.count": () => knownMembers()?.count,
  "members.preview": () => knownMembers()?.preview,
};

function measuredDiscovery(): Extract<
  OnboardingSessionDiscovery,
  { status: "measured" }
> | null {
  const { discovery } = foldOnboardingSessionDiscovery({
    absent: [],
    analyzed: [{ harness: HARNESS, sessions: ANALYZED_SESSIONS }],
    bytes: null,
    estimate: {
      remainingMinutes: REMAINING_MINUTES,
      status: OnboardingAnalysisEstimateStatus.Measured,
    },
    found: [{ harness: HARNESS, sessions: FOUND_SESSIONS }],
    label: (harness) => `Label:${harness}`,
    logBytes: LOG_BYTES,
    quality: OnboardingEnumerationQuality.Whole,
  });
  return discovery.status === "measured" ? discovery : null;
}

function knownMembers(): Extract<
  OnboardingOrganizationMembers,
  { status: "known" }
> | null {
  const members = foldOnboardingOrganizationMembers(
    {
      status: "resolved",
      users: [makeUser(SIGNER_ID), makeUser(TEAMMATE_ID)],
    },
    SIGNER_ID
  );
  return members.status === "known" ? members : null;
}

function makeUser(id: string): User {
  return {
    active: true,
    avatarUrl: null,
    clerkId: `clerk-${id}`,
    createdAt: new Date("2025-06-01"),
    email: `${id}@example.com`,
    firstName: "Given",
    githubUsername: null,
    id,
    lastName: null,
    linearId: null,
    organizationId: "org-1",
    phoneNumber: null,
    role: ApproverRole.Engineer,
    slackId: null,
    updatedAt: new Date("2025-06-01"),
  };
}
