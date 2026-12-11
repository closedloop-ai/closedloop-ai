import { withDb } from "@repo/database";
import { getPrismaErrorCode } from "@/lib/db-utils";
import {
  type RecordWriteInTransaction,
  writeInShape,
  writeRecorded,
} from "@/lib/record-write-in-transaction";
import type { OnboardingWrite } from "../onboarding-receipt";

const PRISMA_UNIQUE_VIOLATION = "P2002";

const ATTEMPT_SELECT = {
  id: true,
  experienceVariant: true,
  host: true,
  state: true,
  revision: true,
  lastCommandId: true,
  accountSkippedAt: true,
  desktopDownloadedAt: true,
  tourCompletedAt: true,
  invitesSentAt: true,
  completedAt: true,
  createdAt: true,
} as const;

export type OnboardingAttemptRecord = {
  id: string;
  experienceVariant: string;
  host: string;
  state: unknown;
  revision: number;
  lastCommandId: string | null;
  accountSkippedAt: Date | null;
  desktopDownloadedAt: Date | null;
  tourCompletedAt: Date | null;
  invitesSentAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
};

export type OnboardingAttemptMarkers = {
  accountSkippedAt?: Date;
  desktopDownloadedAt?: Date;
  tourCompletedAt?: Date;
  completedAt?: Date;
};

export type OnboardingAttemptWrite = {
  organizationId: string;
  userId: string;
  state: object;
  commandId: string;
  markers: OnboardingAttemptMarkers;
};

export const guidedOnboardingAttemptStore = {
  find(
    organizationId: string,
    userId: string
  ): Promise<OnboardingAttemptRecord | null> {
    return withDb((db) =>
      db.onboardingAttempt.findFirst({
        where: { organizationId, userId },
        select: ATTEMPT_SELECT,
      })
    );
  },

  async compareAndSwap(
    write: OnboardingAttemptWrite & { revision: number },
    recordWrite?: RecordWriteInTransaction<OnboardingWrite>
  ): Promise<number> {
    const swap = () =>
      withDb((db) =>
        db.onboardingAttempt.updateMany({
          where: {
            userId: write.userId,
            organizationId: write.organizationId,
            revision: write.revision,
          },
          data: {
            state: write.state,
            revision: write.revision + 1,
            lastCommandId: write.commandId,
            ...write.markers,
          },
        })
      );
    return await writeInShape(recordWrite, {
      unrecorded: async () => {
        const { count } = await swap();
        return count;
      },
      recorded: (record) =>
        withDb.tx(async (tx) => {
          const { count } = await swap();
          if (count === 1) {
            await record(tx, { changed: true });
          }
          return count;
        }),
    });
  },

  async create(
    write: OnboardingAttemptWrite & { experienceVariant: string; host: string },
    recordWrite?: RecordWriteInTransaction<OnboardingWrite>
  ): Promise<OnboardingAttemptRecord | null> {
    try {
      return await writeRecorded(
        recordWrite,
        () =>
          withDb((db) =>
            db.onboardingAttempt.create({
              data: {
                userId: write.userId,
                organizationId: write.organizationId,
                experienceVariant: write.experienceVariant,
                host: write.host,
                state: write.state,
                revision: 1,
                lastCommandId: write.commandId,
                ...write.markers,
              },
              select: ATTEMPT_SELECT,
            })
          ),
        () => ({ changed: true })
      );
    } catch (error) {
      if (getPrismaErrorCode(error) === PRISMA_UNIQUE_VIOLATION) {
        return null;
      }
      throw error;
    }
  },

  async markInvitesSent(params: {
    organizationId: string;
    userId: string;
  }): Promise<number> {
    const { count } = await withDb((db) =>
      db.onboardingAttempt.updateMany({
        where: {
          userId: params.userId,
          organizationId: params.organizationId,
          invitesSentAt: null,
        },
        data: { invitesSentAt: new Date() },
      })
    );
    return count;
  },
};

export const FIRST_RUN_REVISION = 0;
