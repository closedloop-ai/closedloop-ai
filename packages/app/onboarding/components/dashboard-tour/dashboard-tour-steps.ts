import { DashboardTourAnchor } from "../../../insights/components/overview/dashboard-tour-anchors";
import {
  DESKTOP_DOWNLOAD_DESCRIPTION,
  DESKTOP_DOWNLOAD_EYEBROW,
  DESKTOP_DOWNLOAD_TITLE,
} from "../../lib/desktop-download-copy";
import type { TourAnchoredStep } from "./dashboard-tour-types";

export const DASHBOARD_TOUR_STEPS: readonly TourAnchoredStep[] = [
  {
    sel: DashboardTourAnchor.Stats,
    eyebrow: "Your numbers",
    title: "Start with the headline metrics",
    body: "Sessions, AI spend, PRs shipped, PR size, and merged code update as more of your history is analyzed.",
  },
  {
    sel: DashboardTourAnchor.Impact,
    eyebrow: "AI impact",
    title: "Connect spend to shipped work",
    body: "See how model cost translates into pull requests, merged code, and the repositories where agents create the most value.",
  },
  {
    sel: DashboardTourAnchor.Activity,
    eyebrow: "Activity",
    title: "See when the work happens",
    body: "Each agent run and human input appears here, making working patterns and bursts of activity easy to spot.",
  },
  {
    sel: DashboardTourAnchor.Sessions,
    eyebrow: "Sessions",
    title: "Open any session for the full story",
    body: "Recent sessions show the harness, duration, and work performed. Open one to review the complete session trace.",
  },
  {
    sel: DashboardTourAnchor.Models,
    eyebrow: "Models",
    title: "Understand where model spend goes",
    body: "Track model cost over time and compare how Claude, Codex, and other models contribute to your work.",
  },
  {
    sel: DashboardTourAnchor.Prs,
    eyebrow: "Pull requests",
    title: "Track shipping velocity",
    body: "Follow merged pull requests over time to see whether changes to your agentic workflow are helping you ship faster.",
  },
];

export const REDUCED_DASHBOARD_TOUR_STEPS_DESKTOP_DOWNLOAD: readonly TourAnchoredStep[] =
  [
    {
      sel: DashboardTourAnchor.GettingStarted,
      eyebrow: DESKTOP_DOWNLOAD_EYEBROW,
      title: DESKTOP_DOWNLOAD_TITLE,
      body: DESKTOP_DOWNLOAD_DESCRIPTION,
    },
  ];
