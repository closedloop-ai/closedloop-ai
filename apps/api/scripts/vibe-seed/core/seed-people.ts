import { ApproverRole } from "@repo/api/src/types/user";
import {
  VIBE_SEED_CORPUS_NAMED_TEAMMATE,
  VIBE_SEED_SIGNED_IN_LOGIN,
} from "@repo/api/src/vibe-seed-corpus";
import { LOCAL_TRUSTED_USER_ID } from "@repo/auth/auth-mode";
import { VIBE_SEED_SIGNED_IN_PROFILE } from "./seed-identity";

export type VibeSeedPerson = {
  readonly clerkId: string;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly role: ApproverRole;
  readonly githubUsername: string;
};

const EMAIL_DOMAIN = "acmeco.example";

export const VIBE_SEED_OWNER: VibeSeedPerson = {
  clerkId: "user_vibe_seed_maya_okafor",
  email: `maya.okafor@${EMAIL_DOMAIN}`,
  firstName: "Maya",
  lastName: "Okafor",
  role: ApproverRole.TechLead,
  githubUsername: "mayaokafor",
};

export const VIBE_SEED_SIGNED_IN_PERSON: VibeSeedPerson = {
  clerkId: LOCAL_TRUSTED_USER_ID,
  ...VIBE_SEED_SIGNED_IN_PROFILE,
  role: ApproverRole.Pm,
  githubUsername: VIBE_SEED_SIGNED_IN_LOGIN,
};

export const VIBE_SEED_TEAMMATES: readonly VibeSeedPerson[] = [
  {
    clerkId: "user_vibe_seed_daveth_reyes",
    email: `daveth.reyes@${EMAIL_DOMAIN}`,
    firstName: "Daveth",
    lastName: "Reyes",
    role: ApproverRole.Engineer,
    githubUsername: "dreyes",
  },
  {
    clerkId: "user_vibe_seed_priya_raman",
    email: `priya.raman@${EMAIL_DOMAIN}`,
    firstName: "Priya",
    lastName: "Raman",
    role: ApproverRole.Pm,
    githubUsername: "priyaraman",
  },
  {
    clerkId: "user_vibe_seed_tomas_lindqvist",
    email: `tomas.lindqvist@${EMAIL_DOMAIN}`,
    ...VIBE_SEED_CORPUS_NAMED_TEAMMATE,
    role: ApproverRole.Engineer,
  },
  {
    clerkId: "user_vibe_seed_grace_chen",
    email: `grace.chen@${EMAIL_DOMAIN}`,
    firstName: "Grace",
    lastName: "Chen",
    role: ApproverRole.Designer,
    githubUsername: "gracechen",
  },
  {
    clerkId: "user_vibe_seed_samuel_adeyemi",
    email: `samuel.adeyemi@${EMAIL_DOMAIN}`,
    firstName: "Samuel",
    lastName: "Adeyemi",
    role: ApproverRole.Engineer,
    githubUsername: "sadeyemi",
  },
];

export const VIBE_GOLDEN_USERS = [
  {
    sourceFirstName: "testuser2",
    firstName: "Amara",
    lastName: "Diallo",
    email: `amara.diallo@${EMAIL_DOMAIN}`,
    avatarHandle: "amaradiallo",
  },
  {
    sourceFirstName: "testuser4",
    firstName: "Elena",
    lastName: "Morales",
    email: `elena.morales@${EMAIL_DOMAIN}`,
    avatarHandle: "elenamorales",
  },
  {
    sourceFirstName: "testuser5",
    firstName: "Kai",
    lastName: "Nakamura",
    email: `kai.nakamura@${EMAIL_DOMAIN}`,
    avatarHandle: "kainakamura",
  },
  {
    sourceFirstName: "testuser6",
    firstName: "Leila",
    lastName: "Haddad",
    email: `leila.haddad@${EMAIL_DOMAIN}`,
    avatarHandle: "leilahaddad",
  },
] as const;
