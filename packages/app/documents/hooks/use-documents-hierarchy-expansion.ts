"use client";

import { useArtifactHierarchyExpansion } from "@repo/app/shared/hooks/use-artifact-hierarchy-expansion";
import { HIERARCHY_EXPANDED_PARAM } from "@repo/app/shared/lib/hierarchy-expanded-param";

export const DOCUMENTS_HIERARCHY_EXPANDED_PARAM = HIERARCHY_EXPANDED_PARAM;

export const useDocumentsHierarchyExpansion = useArtifactHierarchyExpansion;
