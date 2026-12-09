import { seedInboxNotifications } from "../core/base-seed-inbox";
import { seedArchivedProject } from "../domain/archived-project";
import { seedCustomFieldReferences } from "../domain/custom-field-references";
import { seedDocumentActivity } from "../domain/document-activity";
import { seedFavorites } from "../domain/favorites";
import { seedFirstPartyNotifications } from "../domain/first-party-notifications";
import { seedGridPreferences } from "../domain/grid-preferences";
import { seedOrgDocuments } from "../domain/org-documents";
import { seedTags } from "../domain/tags";
import type { VibeSeedStage } from "../stage";

export const STAGES: readonly VibeSeedStage[] = [
  {
    name: "org-documents",
    models: [],
    run: seedOrgDocuments,
  },
  {
    name: "archived-project",
    models: [],
    run: seedArchivedProject,
  },
  {
    name: "document-activity",
    models: ["ArtifactActivityEvent"],
    run: seedDocumentActivity,
  },
  {
    name: "inbox-notifications",
    models: [],
    run: seedInboxNotifications,
  },
  {
    name: "first-party-notifications",
    models: ["Notification"],
    run: seedFirstPartyNotifications,
  },
  {
    name: "tags",
    models: ["Tag", "TagArtifact", "TagProject"],
    run: seedTags,
  },
  {
    name: "favorites",
    models: ["FavoriteArtifact", "FavoriteProject"],
    run: seedFavorites,
  },
  {
    name: "grid-preferences",
    models: ["GridPreference"],
    run: seedGridPreferences,
  },
  {
    name: "custom-field-references",
    models: ["CustomFieldValueReference"],
    run: seedCustomFieldReferences,
  },
];
