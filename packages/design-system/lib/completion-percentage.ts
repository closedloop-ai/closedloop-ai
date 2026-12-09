
export type CompletionDisplay = {
  clamped: number;
  isComplete: boolean;
  percentage: number;
};

export function resolveCompletionDisplay(value: number): CompletionDisplay {
  if (!Number.isFinite(value)) {
    return { clamped: 0, isComplete: false, percentage: 0 };
  }

  const clamped = Math.max(0, Math.min(100, value));

  if (clamped >= 100) {
    return { clamped, isComplete: true, percentage: 100 };
  }
  if (clamped <= 0) {
    return { clamped, isComplete: false, percentage: 0 };
  }
  return {
    clamped,
    isComplete: false,
    percentage: Math.min(99, Math.round(clamped)),
  };
}
