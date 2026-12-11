import { z } from "zod";

const cloudBranchIdSchema = z.uuid();

export function isValidCloudBranchId(value: string): boolean {
  return cloudBranchIdSchema.safeParse(value).success;
}
