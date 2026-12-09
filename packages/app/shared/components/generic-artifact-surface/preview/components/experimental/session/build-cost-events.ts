import type { TimelineCostEvent, TimelineMarker } from "./mock-detail";

const COST_EVENT_PROFILE = [
  { at: 0.01, weight: 0.05, model: 0, phase: "Planning" },
  { at: 0.04, weight: 0.08, model: 0, phase: "Research" },
  { at: 0.28, weight: 0.09, model: 0, phase: "Research" },
  { at: 0.32, weight: 0.12, model: 0, phase: "Implementation" },
  { at: 0.36, weight: 0.1, model: 1, phase: "Implementation" },
  { at: 0.42, weight: 0.11, model: 0, phase: "Implementation" },
  { at: 0.47, weight: 0.09, model: 1, phase: "Verification" },
  { at: 0.53, weight: 0.08, model: 0, phase: "Implementation" },
  { at: 0.72, weight: 0.08, model: 0, phase: "Verification" },
  { at: 0.78, weight: 0.07, model: 1, phase: "Implementation" },
  { at: 0.86, weight: 0.06, model: 0, phase: "Verification" },
  { at: 0.94, weight: 0.07, model: 0, phase: "Verification" },
] as const;

export function buildCostEvents(
  totalCost: number,
  durationMinutes: number,
  primaryModel: string,
  traceRows: number,
  markers: readonly TimelineMarker[]
): TimelineCostEvent[] {
  if (totalCost <= 0) {
    return [];
  }
  if (durationMinutes <= 0) {
    return [
      {
        atMinutes: 0,
        model: primaryModel,
        phase: "Planning",
        cIn: totalCost * 0.08,
        cOut: totalCost * 0.23,
        cCache: totalCost * 0.69,
        traceRow: 0,
      },
    ];
  }
  const secondaryModel =
    primaryModel.includes("opus") || primaryModel.includes("sonnet")
      ? "claude-haiku-4-5"
      : primaryModel;

  const markerSamples = [
    ...new Set(markers.map((marker) => marker.atMinutes)),
  ].map((atMinutes) => ({
    atMinutes,
    weight: 0.015,
    model: primaryModel,
    phase: "Verification" as const,
  }));
  const samples = [
    ...COST_EVENT_PROFILE.map((event) => ({
      atMinutes: durationMinutes * event.at,
      weight: event.weight,
      model: event.model === 0 ? primaryModel : secondaryModel,
      phase: event.phase,
    })),
    ...markerSamples,
  ];
  const totalWeight = samples.reduce((sum, event) => sum + event.weight, 0);

  return samples.map((event) => {
    const eventCost = totalCost * (event.weight / totalWeight);
    return {
      atMinutes: event.atMinutes,
      model: event.model,
      phase: event.phase,
      cIn: eventCost * 0.08,
      cOut: eventCost * 0.23,
      cCache: eventCost * 0.69,
      traceRow: Math.min(
        Math.max(0, traceRows - 1),
        Math.floor((event.atMinutes / durationMinutes) * traceRows)
      ),
    };
  });
}
