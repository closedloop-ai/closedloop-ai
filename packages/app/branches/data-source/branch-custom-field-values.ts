import {
  CustomFieldEntityType,
  type CustomFieldValueDetail,
} from "@repo/api/src/types/custom-field";
import { readEntityCustomFieldValues } from "../../custom-fields/lib/read-entity-custom-field-values";

export type BranchCustomFieldValuesRead = {
  customFieldValues?(
    artifactId: string
  ): Promise<readonly CustomFieldValueDetail[]>;
};

export function httpBranchCustomFieldValuesRead(api: {
  get<T>(path: string): Promise<T>;
}): Required<BranchCustomFieldValuesRead> {
  return {
    customFieldValues: (artifactId) =>
      readEntityCustomFieldValues(
        api,
        CustomFieldEntityType.Branch,
        artifactId
      ),
  };
}
