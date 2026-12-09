import {
  isMeteredBillingMode,
  isSubscriptionBillingMode,
  METERED_BILLING_MODES,
  SUBSCRIPTION_BILLING_MODES,
} from "@repo/api/src/types/billing-mode";
import {
  addLedgerCost,
  BILLING_MODES,
  billingLedger,
  emptyLedgerTotals,
  headlineCost,
  METERED_MODES,
  normalizeBillingMode,
  SUBSCRIPTION_MODES,
} from "../../../desktop/src/shared/billing-mode";

function sorted(set: ReadonlySet<string>): string[] {
  return [...set].sort();
}

describe("SUBSCRIPTION_BILLING_MODES ↔ desktop SUBSCRIPTION_MODES parity (FEA-3104)", () => {
  it("the API copy is exactly equal to the desktop canonical set", () => {
    expect(sorted(SUBSCRIPTION_BILLING_MODES)).toEqual(
      sorted(SUBSCRIPTION_MODES)
    );
  });

  it("both sets pin the same 7 subscription-covered modes", () => {
    const expected = [
      "codex_subscription",
      "copilot_seat",
      "cursor_pro",
      "max_20x",
      "max_5x",
      "pro",
      "subscription_unknown",
    ];
    expect(sorted(SUBSCRIPTION_BILLING_MODES)).toEqual(expected);
    expect(sorted(SUBSCRIPTION_MODES)).toEqual(expected);
  });
});

describe("METERED_BILLING_MODES ↔ desktop METERED_MODES parity (ISS-4773)", () => {
  it("the API copy is exactly equal to the desktop canonical set", () => {
    expect(sorted(METERED_BILLING_MODES)).toEqual(sorted(METERED_MODES));
  });

  it("both sets pin the same 2 confirmed-metered modes", () => {
    const expected = ["api", "cursor_api"];
    expect(sorted(METERED_BILLING_MODES)).toEqual(expected);
    expect(sorted(METERED_MODES)).toEqual(expected);
  });

  it("the two sets are disjoint, so no mode can be both covered and billed", () => {
    const overlap = [...METERED_BILLING_MODES].filter((mode) =>
      SUBSCRIPTION_BILLING_MODES.has(mode)
    );
    expect(overlap).toEqual([]);
  });
});

describe("desktop ↔ cloud classification agreement over the whole union (ISS-5445)", () => {
  it("every mode is classified identically by both surfaces' decision functions", () => {
    for (const mode of BILLING_MODES) {
      const ledger = billingLedger(mode);
      expect({ mode, subscription: isSubscriptionBillingMode(mode) }).toEqual({
        mode,
        subscription: ledger === "subscription",
      });
      expect({ mode, metered: isMeteredBillingMode(mode) }).toEqual({
        mode,
        metered: ledger === "metered",
      });
    }
  });

  it("opencode is NOT subscription-covered on either surface (ISS-5445 ruling)", () => {
    expect(billingLedger("opencode")).toBe("unknown");
    expect(isSubscriptionBillingMode("opencode")).toBe(false);
    expect(isMeteredBillingMode("opencode")).toBe(false);
  });

  it("keeps the honest branch reachable: the literal `unknown` is still unknown", () => {
    expect(billingLedger("unknown")).toBe("unknown");
    expect(isSubscriptionBillingMode("unknown")).toBe(false);
    expect(isMeteredBillingMode("unknown")).toBe(false);
  });

  it("an unrecognized peer value degrades to unknown on both surfaces, and never throws", () => {
    const fromFutureBuild = "anthropic_flex_2027";
    expect(() =>
      billingLedger(normalizeBillingMode(fromFutureBuild))
    ).not.toThrow();
    expect(billingLedger(normalizeBillingMode(fromFutureBuild))).toBe(
      "unknown"
    );
    expect(isSubscriptionBillingMode(fromFutureBuild)).toBe(false);
    expect(isMeteredBillingMode(fromFutureBuild)).toBe(false);
    for (const junk of [null, undefined, "", 42, {}, []]) {
      expect(isSubscriptionBillingMode(junk)).toBe(false);
      expect(isMeteredBillingMode(junk)).toBe(false);
      expect(billingLedger(normalizeBillingMode(junk))).toBe("unknown");
    }
  });

  it("emits no re-classified wire value, so there is no skew window at all", () => {
    const classifyOnPeer = (mode: string): string => {
      if (METERED_BILLING_MODES.has(mode)) {
        return "metered";
      }
      return SUBSCRIPTION_BILLING_MODES.has(mode) ? "subscription" : "unknown";
    };
    for (const mode of BILLING_MODES) {
      expect({ mode, ledger: classifyOnPeer(mode) }).toEqual({
        mode,
        ledger: billingLedger(mode),
      });
    }
    expect(classifyOnPeer("api")).toBe("metered");
    expect(billingLedger("api")).toBe("metered");
  });
});

describe("ledger totals still reconcile to total spend after the move (ISS-5445)", () => {
  it("the three buckets sum to total spend across a mixed corpus", () => {
    const corpus = BILLING_MODES.map((mode, index) => ({
      mode,
      cost: (index + 1) * 1.25,
    }));
    const totals = corpus.reduce(
      (acc, row) => addLedgerCost(acc, row.mode, row.cost),
      emptyLedgerTotals()
    );
    const expectedTotal = corpus.reduce((sum, row) => sum + row.cost, 0);
    expect(totals.metered + totals.subscription + totals.unknown).toBeCloseTo(
      expectedTotal,
      10
    );
  });

  it("paid OpenCode spend REACHES the headline; only covered spend is excluded", () => {
    const paid = addLedgerCost(emptyLedgerTotals(), "api", 2265.56);
    expect(paid).toEqual({ metered: 2265.56, subscription: 0, unknown: 0 });
    expect(headlineCost(paid)).toBeCloseTo(2265.56, 10);

    const legacy = addLedgerCost(emptyLedgerTotals(), "opencode", 2265.56);
    expect(legacy).toEqual({ metered: 0, subscription: 0, unknown: 2265.56 });
    expect(headlineCost(legacy)).toBeCloseTo(2265.56, 10);

    const covered = addLedgerCost(emptyLedgerTotals(), "pro", 2265.56);
    expect(headlineCost(covered)).toBe(0);
  });
});
