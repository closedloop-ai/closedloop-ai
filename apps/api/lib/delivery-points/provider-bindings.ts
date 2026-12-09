import type { NumeratorProvider } from "@repo/api/src/types/numerator-provider";
import { NumeratorProvider as NumeratorProviderValues } from "@repo/api/src/types/numerator-provider";
import { DeliveryPointProvider } from "@repo/database";

export type DeliveryProviderBinding =
  | { readonly kind: "derived" }
  | {
      readonly kind: "association";
      readonly storedAs: DeliveryPointProvider;
    };

export const DELIVERY_PROVIDER_BINDINGS: Record<
  NumeratorProvider,
  DeliveryProviderBinding
> = {
  [NumeratorProviderValues.Loc]: { kind: "derived" },
  [NumeratorProviderValues.Pensero]: {
    kind: "association",
    storedAs: DeliveryPointProvider.PENSERO,
  },
};

export function deliveryPointProviderFor(
  providerId: NumeratorProvider
): DeliveryPointProvider | null {
  const binding = DELIVERY_PROVIDER_BINDINGS[providerId];
  return binding.kind === "association" ? binding.storedAs : null;
}
