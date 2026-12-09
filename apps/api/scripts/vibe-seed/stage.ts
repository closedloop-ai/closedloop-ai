import type { PrismaClient } from "@repo/database";

export type VibeSeedStage = {
  readonly name: string;
  readonly models: readonly string[];
  readonly run: (context: VibeSeedContext) => Promise<void>;
};

export type VibeSeedContext = {
  readonly prisma: PrismaClient;
  readonly organizationId: string;
  readonly userId: string;
  readonly desktopStorePath: string | null;
  readonly corpusShiftMs: number;
  readonly desktopAuth: VibeDesktopAuthMaterial | null;
  readonly now: Date;
  readonly log: (message: string) => void;
};

export type VibeDesktopAuthMaterial = {
  readonly refreshToken: string;
  readonly publicKeySpki: string;
  readonly gatewayId: string;
};
