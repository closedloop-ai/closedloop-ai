import { relabelGoldenUsers } from "../core/org-people";
import type { VibeSeedStage } from "../stage";
import { STAGES as coreStages } from "./core";
import { STAGES as deliveryStages } from "./delivery";
import { STAGES as derivedStages } from "./derived";
import { STAGES as desktopAuthStages } from "./desktop-auth";
import { STAGES as desktopSyncStages } from "./desktop-sync";
import { STAGES as domainStages } from "./domain";
import { STAGES as githubStages } from "./github";

export const VIBE_SEED_STAGES: readonly VibeSeedStage[] = [
  ...coreStages,
  ...desktopSyncStages,
  ...domainStages,
  ...githubStages,
  {
    name: "relabel-golden-users",
    models: [],
    run: relabelGoldenUsers,
  },
  ...deliveryStages,
  ...derivedStages,
  ...desktopAuthStages,
];
