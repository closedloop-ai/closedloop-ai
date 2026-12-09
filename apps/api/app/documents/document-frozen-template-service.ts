import { withDb } from "@repo/database";
import { isFrozenTemplateType } from "./frozen-template";

export const documentFrozenTemplateService = {
  async isFrozenTemplateTarget(
    id: string,
    organizationId: string
  ): Promise<boolean> {
    const target = await withDb((db) =>
      db.artifact.findFirst({
        where: { id, organizationId },
        select: { subtype: true },
      })
    );
    return isFrozenTemplateType(target?.subtype);
  },
};
