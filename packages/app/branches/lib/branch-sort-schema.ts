import { z } from "zod";
import { persistedEnumValues } from "../../shared/lib/view-state-axes";
import { normalizeStoredBranchSortKey } from "./branch-column-renames";
import {
  DEFAULT_BRANCH_SORT_DIR,
  DEFAULT_BRANCH_SORT_KEY,
  BranchSortDir as SortDir,
  BranchSortKey as SortKey,
} from "./branch-sort-group";

export const BRANCH_STORED_SORT_KEY_SCHEMA = z
  .preprocess(
    normalizeStoredBranchSortKey,
    z.enum(persistedEnumValues(SortKey))
  )
  .catch(DEFAULT_BRANCH_SORT_KEY)
  .default(DEFAULT_BRANCH_SORT_KEY);

export const BRANCH_STORED_SORT_DIR_SCHEMA = z
  .enum(persistedEnumValues(SortDir))
  .catch(DEFAULT_BRANCH_SORT_DIR)
  .default(DEFAULT_BRANCH_SORT_DIR);
