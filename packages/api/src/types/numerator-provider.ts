export const NumeratorProvider = {
  Loc: "loc",
  Pensero: "pensero",
} as const;
export type NumeratorProvider =
  (typeof NumeratorProvider)[keyof typeof NumeratorProvider];

export type NumeratorProviderDescriptor = {
  readonly id: NumeratorProvider;
  readonly unitLabel: string;
  readonly shortUnitLabel: string;
  readonly unitName: string;
  readonly fractionDigits: number;
  readonly requiresAssociation: boolean;
};

export const DEFAULT_NUMERATOR_PROVIDER: NumeratorProvider =
  NumeratorProvider.Loc;

export const NUMERATOR_PROVIDER_DESCRIPTORS: Record<
  NumeratorProvider,
  NumeratorProviderDescriptor
> = {
  [NumeratorProvider.Loc]: {
    id: NumeratorProvider.Loc,
    unitLabel: "LOC",
    shortUnitLabel: "LOC",
    unitName: "lines of code",
    fractionDigits: 0,
    requiresAssociation: false,
  },
  [NumeratorProvider.Pensero]: {
    id: NumeratorProvider.Pensero,
    unitLabel: "Pensero pts",
    shortUnitLabel: "Pts",
    unitName: "Pensero delivery points",
    fractionDigits: 1,
    requiresAssociation: true,
  },
};

export type NumeratorBasis = {
  readonly providerId: NumeratorProvider;
  readonly unitLabel: string;
};

export function parseNumeratorProvider(
  value: unknown
): NumeratorProvider | null {
  if (typeof value !== "string") {
    return null;
  }
  const members: readonly string[] = Object.values(NumeratorProvider);
  return members.includes(value) ? (value as NumeratorProvider) : null;
}

export function numeratorProviderDescriptor(
  providerId: NumeratorProvider
): NumeratorProviderDescriptor {
  return NUMERATOR_PROVIDER_DESCRIPTORS[providerId];
}

export function numeratorBasisFor(
  providerId: NumeratorProvider
): NumeratorBasis {
  return {
    providerId,
    unitLabel: NUMERATOR_PROVIDER_DESCRIPTORS[providerId].unitLabel,
  };
}

export function perDollarLabelFor(providerId: NumeratorProvider): string {
  return `${NUMERATOR_PROVIDER_DESCRIPTORS[providerId].unitLabel} / $`;
}

export function perDollarShortLabelFor(providerId: NumeratorProvider): string {
  return `${NUMERATOR_PROVIDER_DESCRIPTORS[providerId].shortUnitLabel} / $`;
}

export function perDollarUnitLabelFor(providerId: NumeratorProvider): string {
  return `${NUMERATOR_PROVIDER_DESCRIPTORS[providerId].unitLabel}/$`;
}
