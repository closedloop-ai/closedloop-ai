export const roundingFixtures = {
  twoTinyCharges: {
    exactLeafUsd: ["0.0024996", "0.0024996"],
    headlineUsd: "0.0049992",
    bookedLeafMicros: [2500, 2499],
    displayedCents: 0,
  },
  oneTinyCharge: {
    exactLeafUsd: ["0.0049996"],
    headlineUsd: "0.0049996",
    bookedLeafMicros: [5000],
    displayedCents: 0,
  },
  twoDays: {
    exactLeafUsd: ["228.874", "228.894"],
    headlineUsd: "457.768",
    days: ["2026-12-04", "2026-12-05"],
    displayedLeafCents: [22_888, 22_889],
    displayedCents: 45_777,
  },
  unitTie: {
    recordOrder: [3, 4],
    recipientOrder: ["fixture-org/repo-b", "fixture-org/repo-a"],
    units: [1, 0],
  },
  recipientCentTie: {
    exactLeafUsd: ["0.005", "0.005"],
    displayOrder: ["branch", "Other"],
    displayedLeafCents: [1, 0],
  },
  unknownCentTie: {
    exactLeafUsd: ["0.005", "0.005"],
    displayOrder: ["branch", "Unknown"],
    displayedLeafCents: [1, 0],
  },
  dayCentTie: {
    exactLeafUsd: ["0.005", "0.005"],
    days: ["2026-12-04", "2026-12-05"],
    displayedLeafCents: [1, 0],
  },
} as const;
