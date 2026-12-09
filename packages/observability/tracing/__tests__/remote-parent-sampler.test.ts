import { context, SpanKind } from "@opentelemetry/api";
import {
  type Sampler,
  SamplingDecision,
  TraceIdRatioBasedSampler,
} from "@opentelemetry/sdk-trace-node";
import { describe, expect, it } from "vitest";
import { RemoteParentEntropySampler } from "../remote-parent-sampler";

const ATTACKER_CHOSEN_TRACE_ID = "aabbccddaabbccddaabbccddaabbccdd";
const SAMPLE_RATE = 0.1;

function sample(sampler: Sampler, traceId: string): SamplingDecision {
  return sampler.shouldSample(
    context.active(),
    traceId,
    "GET /branches",
    SpanKind.SERVER,
    {},
    []
  ).decision;
}

describe("the attack premise", () => {
  it("TraceIdRatioBasedSampler accepts an attacker-chosen trace id every time", () => {
    const ratioSampler = new TraceIdRatioBasedSampler(SAMPLE_RATE);

    const decisions = Array.from({ length: 20 }, () =>
      sample(ratioSampler, ATTACKER_CHOSEN_TRACE_ID)
    );

    expect(
      decisions.every((d) => d === SamplingDecision.RECORD_AND_SAMPLED)
    ).toBe(true);
  });
});

describe("RemoteParentEntropySampler", () => {
  it("declines an attacker-chosen accepted id when the server draw says no", () => {
    const sampler = new RemoteParentEntropySampler(SAMPLE_RATE, () => 0.9);

    expect(sample(sampler, ATTACKER_CHOSEN_TRACE_ID)).toBe(
      SamplingDecision.NOT_RECORD
    );
  });

  it("samples when the server draw says yes, regardless of the caller's id", () => {
    const sampler = new RemoteParentEntropySampler(SAMPLE_RATE, () => 0.05);

    expect(sample(sampler, ATTACKER_CHOSEN_TRACE_ID)).toBe(
      SamplingDecision.RECORD_AND_SAMPLED
    );
  });

  it("is not deterministic on the trace id, so an id cannot be ground for", () => {
    const draws = [0.05, 0.9, 0.01, 0.99];
    let next = 0;
    const sampler = new RemoteParentEntropySampler(SAMPLE_RATE, () => {
      const value = draws[next];
      next += 1;
      return value;
    });

    const decisions = draws.map(() =>
      sample(sampler, ATTACKER_CHOSEN_TRACE_ID)
    );

    expect(decisions).toEqual([
      SamplingDecision.RECORD_AND_SAMPLED,
      SamplingDecision.NOT_RECORD,
      SamplingDecision.RECORD_AND_SAMPLED,
      SamplingDecision.NOT_RECORD,
    ]);
  });

  it("honours the configured rate over many server draws", () => {
    let draw = 0;
    const sampler = new RemoteParentEntropySampler(SAMPLE_RATE, () => {
      const value = draw / 100;
      draw += 1;
      return value;
    });

    const sampled = Array.from({ length: 100 }, () =>
      sample(sampler, ATTACKER_CHOSEN_TRACE_ID)
    ).filter((d) => d === SamplingDecision.RECORD_AND_SAMPLED).length;

    expect(sampled).toBe(10);
  });

  it("clamps an out-of-range rate so it cannot become always-on", () => {
    const sampler = new RemoteParentEntropySampler(17, () => 0.999_999);

    expect(sample(sampler, ATTACKER_CHOSEN_TRACE_ID)).toBe(
      SamplingDecision.RECORD_AND_SAMPLED
    );
    expect(
      sample(
        new RemoteParentEntropySampler(-5, () => 0),
        ATTACKER_CHOSEN_TRACE_ID
      )
    ).toBe(SamplingDecision.NOT_RECORD);
  });
});
