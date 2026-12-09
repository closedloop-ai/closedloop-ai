export type BufferedLogLine<TLevel> = {
  level: TLevel;
  line: string;
};

export class PreInitLogBuffer<TLevel> {
  private readonly lines: BufferedLogLine<TLevel>[] = [];
  private open = true;
  private droppedCount = 0;
  private readonly maxLines: number;

  constructor(maxLines: number) {
    this.maxLines = maxLines;
  }

  capture(level: TLevel, line: string): boolean {
    if (!this.open) {
      return false;
    }
    if (this.lines.length >= this.maxLines) {
      this.droppedCount += 1;
      return true;
    }
    this.lines.push({ level, line });
    return true;
  }

  drain(): BufferedLogLine<TLevel>[] {
    this.open = false;
    const drained = [...this.lines];
    this.lines.length = 0;
    return drained;
  }

  get dropped(): number {
    return this.droppedCount;
  }
}
