import {
  type Sampler,
  SamplingDecision,
  type SamplingResult,
} from "@opentelemetry/sdk-trace-node";

export type RandomSource = () => number;

export class RemoteParentEntropySampler implements Sampler {
  private readonly ratio: number;
  private readonly random: RandomSource;

  constructor(ratio: number, random: RandomSource = Math.random) {
    this.ratio = Math.min(1, Math.max(0, ratio));
    this.random = random;
  }

  shouldSample(): SamplingResult {
    return {
      decision:
        this.random() < this.ratio
          ? SamplingDecision.RECORD_AND_SAMPLED
          : SamplingDecision.NOT_RECORD,
    };
  }

  toString(): string {
    return `RemoteParentEntropySampler{${this.ratio}}`;
  }
}
