import { ArtifactSubtype, LinkType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ProjectArtifactBoardSortDirection } from "@repo/api/src/types/project-artifact-board-page";
import { ProjectTreeCategory } from "@repo/api/src/types/project-tree";
import {
  type ProjectTreeRootOrder,
  ProjectTreeRootSort,
} from "@repo/api/src/types/project-tree-root-order";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  ArtifactType,
  ArtifactSubtype as StoredArtifactSubtype,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { DeploymentState } from "@/app/deployments/deployment-state";
import { ProjectHierarchyStaleCursorError } from "./hierarchy-projection";
import { readProjectTreeIncomingLinks } from "./incoming-links";
import { readBoundedProjectHierarchy } from "./project-hierarchy-read";

const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)(
  "bounded project hierarchy (Postgres)",
  () => {
    afterEach(async () => {
      await organizations.cleanup();
    });

    it("hydrates incoming parents for page targets without reading off-page links", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const otherProjectId = await createTestProject(organizationId, user.id);
      await withDb.tx(async (tx) => {
        const makeBranch = (name: string, project: string) =>
          createArtifact(
            tx,
            organizationId,
            project,
            ArtifactType.BRANCH,
            name,
            1,
            BranchStatus.Open
          );
        const internal = await makeBranch("Parent", projectId);
        const visible = await makeBranch("First child", projectId);
        const offPage = await makeBranch("Second child", projectId);
        const external = await makeBranch("External parent", otherProjectId);
        const edge = (
          sourceId: string,
          targetId: string,
          linkType: LinkType
        ) => ({
          organizationId,
          sourceId,
          targetId,
          linkType,
        });
        await tx.artifactLink.createMany({
          data: [
            edge(internal.id, visible.id, LinkType.Produces),
            edge(internal.id, offPage.id, LinkType.Produces),
            edge(external.id, visible.id, LinkType.Produces),
            edge(external.id, offPage.id, LinkType.Produces),
            edge(external.id, visible.id, LinkType.Blocks),
          ],
        });
        const links = await readProjectTreeIncomingLinks(
          tx,
          organizationId,
          [visible.id],
          [internal.id, visible.id]
        );
        expect(links).toEqual([
          expect.objectContaining({
            linkType: LinkType.Produces,
            sourceId: external.id,
            targetId: visible.id,
          }),
        ]);
      });
    });

    it("elects canonical links and orders mixed-kind children by link rank", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const [firstRoot, secondRoot, firstChild, secondChild] = await withDb.tx(
        async (tx) =>
          Promise.all([
            createArtifact(
              tx,
              organizationId,
              projectId,
              ArtifactType.BRANCH,
              "First root",
              10,
              BranchStatus.Open
            ),
            createArtifact(
              tx,
              organizationId,
              projectId,
              ArtifactType.DEPLOYMENT,
              "Second root",
              20,
              DeploymentState.Success
            ),
            createArtifact(
              tx,
              organizationId,
              projectId,
              ArtifactType.SESSION,
              "First child",
              999,
              SESSION_STATUS.ACTIVE
            ),
            createArtifact(
              tx,
              organizationId,
              projectId,
              ArtifactType.DEPLOYMENT,
              "Second child",
              0,
              DeploymentState.Success
            ),
          ])
      );
      await withDb((db) =>
        db.artifactLink.createMany({
          data: [
            {
              organizationId,
              sourceId: firstRoot.id,
              targetId: firstChild.id,
              linkType: LinkType.Produces,
              sortOrder: 90,
              createdAt: new Date("2026-10-20T00:00:00.000Z"),
            },
            {
              organizationId,
              sourceId: secondRoot.id,
              targetId: firstChild.id,
              linkType: LinkType.Produces,
              sortOrder: 5,
              createdAt: new Date("2026-10-20T00:00:01.000Z"),
              metadata: {
                hierarchy: { canonical: true, managed: true, version: 1 },
              },
            },
            {
              organizationId,
              sourceId: secondRoot.id,
              targetId: secondChild.id,
              linkType: LinkType.Produces,
              sortOrder: 1,
              createdAt: new Date("2026-10-20T00:00:02.000Z"),
            },
          ],
        })
      );

      const result = await withDb.tx((tx) =>
        readBoundedProjectHierarchy(tx, projectId, organizationId, {
          hierarchy: true,
          limit: 2,
        })
      );

      expect(result.window.rootIds).toEqual([firstRoot.id, secondRoot.id]);
      expect(result.state.canonicalParents.get(firstChild.id)?.parentId).toBe(
        secondRoot.id
      );
      expect(result.state.childrenByParent.get(secondRoot.id)).toEqual([
        secondChild.id,
        firstChild.id,
      ]);
      expect(result.state.artifactsById.get(firstChild.id)?.sortOrder).toBe(5);
      expect(result.state.artifactsById.get(secondChild.id)?.sortOrder).toBe(1);

      const firstPage = await withDb.tx((tx) =>
        readBoundedProjectHierarchy(tx, projectId, organizationId, {
          childLimit: 1,
          hierarchy: true,
          parentArtifactId: secondRoot.id,
        })
      );
      expect(firstPage.window.rootIds).toEqual([secondChild.id]);
      expect(firstPage.window.nextCursor).toEqual(expect.any(String));

      const secondPage = await withDb.tx((tx) =>
        readBoundedProjectHierarchy(tx, projectId, organizationId, {
          childCursor: firstPage.window.nextCursor,
          childLimit: 1,
          hierarchy: true,
          parentArtifactId: secondRoot.id,
        })
      );
      expect(secondPage.window.rootIds).toEqual([firstChild.id]);
      expect(secondPage.state.artifactsById.get(firstChild.id)?.sortOrder).toBe(
        5
      );
    });

    it("continues the full root sort in All Artifacts and typed tabs", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const names = ["Zulu", "Beta", "Älpha"];
      const [zulu, beta, alpha] = await withDb.tx((tx) =>
        Promise.all(
          names.map((name, index) =>
            createArtifact(
              tx,
              organizationId,
              projectId,
              ArtifactType.BRANCH,
              name,
              index,
              BranchStatus.Open
            )
          )
        )
      );
      const rootOrder: ProjectTreeRootOrder = {
        by: ProjectTreeRootSort.Title,
        direction: ProjectArtifactBoardSortDirection.Asc,
      };
      const read = (category?: ProjectTreeCategory, rootCursor?: string) =>
        withDb.tx((tx) =>
          readBoundedProjectHierarchy(tx, projectId, organizationId, {
            hierarchy: true,
            limit: 1,
            rootOrder,
            category,
            rootCursor,
          })
        );
      const first = await read();
      const typed = await read(ProjectTreeCategory.Branches);
      expect(first.window.rootIds).toEqual([alpha.id]);
      expect(first.window.rootOrder).toEqual(rootOrder);
      expect(typed.window.rootIds).toEqual([alpha.id]);

      const typedCursor = typed.window.rootNextCursor;
      expect(typedCursor).toEqual(expect.any(String));
      const second = await read(ProjectTreeCategory.Branches, typedCursor);
      expect(second.window.rootIds).toEqual([beta.id]);
      const third = await read(
        ProjectTreeCategory.Branches,
        second.window.rootNextCursor
      );
      expect(third.window.rootIds).toEqual([zulu.id]);
      expect(third.window.rootNextCursor).toBeUndefined();
      await expect(read(undefined, typedCursor)).rejects.toThrow(
        ProjectHierarchyStaleCursorError
      );

      await withDb((db) =>
        db.artifact.update({
          where: { id: zulu.id },
          data: { name: "Aardvark" },
        })
      );
      await expect(
        read(ProjectTreeCategory.Branches, typedCursor)
      ).rejects.toThrow(ProjectHierarchyStaleCursorError);
    });

    it("sorts a custom select by its live labels before applying the page limit", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const { earlier, later, field } = await withDb.tx(async (tx) => {
        const earlier = await createArtifact(
          tx,
          organizationId,
          projectId,
          ArtifactType.DOCUMENT,
          "Earlier by rank",
          1,
          DocumentStatus.Draft,
          ArtifactSubtype.Prd
        );
        const later = await createArtifact(
          tx,
          organizationId,
          projectId,
          ArtifactType.DOCUMENT,
          "Later by rank",
          2,
          DocumentStatus.Draft,
          ArtifactSubtype.Prd
        );
        const field = await tx.customField.create({
          data: {
            name: "Labels",
            organizationId,
            fieldType: CustomFieldType.MultiEnum,
            entityTypes: [CustomFieldEntityType.Document],
            isSortable: true,
            showInTable: true,
          },
        });
        const zulu = await tx.customFieldEnumOption.create({
          data: { name: "Zulu", customFieldId: field.id, sortOrder: 0 },
        });
        const alpha = await tx.customFieldEnumOption.create({
          data: { name: "Alpha", customFieldId: field.id, sortOrder: 1 },
        });
        await tx.customFieldValue.createMany({
          data: [
            {
              organizationId,
              customFieldId: field.id,
              entityType: CustomFieldEntityType.Document,
              entityId: earlier.id,
              multiEnumValueIds: [zulu.id],
              peopleValueIds: [],
            },
            {
              organizationId,
              customFieldId: field.id,
              entityType: CustomFieldEntityType.Document,
              entityId: later.id,
              multiEnumValueIds: [alpha.id],
              peopleValueIds: [],
            },
          ],
        });
        return { earlier, later, field };
      });
      const options = {
        hierarchy: true,
        limit: 1,
        category: ProjectTreeCategory.Prds,
        rootOrder: {
          by: field.id,
          direction: ProjectArtifactBoardSortDirection.Asc,
        },
      };
      const first = await withDb.tx((tx) =>
        readBoundedProjectHierarchy(tx, projectId, organizationId, options)
      );
      expect(first.window.rootIds).toEqual([later.id]);
      const second = await withDb.tx((tx) =>
        readBoundedProjectHierarchy(tx, projectId, organizationId, {
          ...options,
          rootCursor: first.window.rootNextCursor,
        })
      );
      expect(second.window.rootIds).toEqual([earlier.id]);
    });

    it("continues across both stored Issue subtypes", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const [feature, issue] = await withDb.tx((tx) =>
        Promise.all(
          [StoredArtifactSubtype.FEATURE, StoredArtifactSubtype.ISSUE].map(
            (subtype, index) =>
              createArtifact(
                tx,
                organizationId,
                projectId,
                ArtifactType.DOCUMENT,
                subtype,
                index + 1,
                DocumentStatus.Draft,
                subtype
              )
          )
        )
      );
      const read = (rootCursor?: string) =>
        withDb.tx((tx) =>
          readBoundedProjectHierarchy(tx, projectId, organizationId, {
            category: ProjectTreeCategory.Features,
            hierarchy: true,
            limit: 1,
            rootCursor,
          })
        );
      const first = await read();
      expect(first.window.rootIds).toEqual([feature.id]);
      expect(first.window.rootNextCursor).toEqual(expect.any(String));
      expect((await read(first.window.rootNextCursor)).window.rootIds).toEqual([
        issue.id,
      ]);
    });

    it.each([
      { label: "default rank", rootOrder: undefined },
      {
        label: "Title with a rank tiebreak",
        rootOrder: {
          by: ProjectTreeRootSort.Title,
          direction: ProjectArtifactBoardSortDirection.Asc,
        },
      },
    ])(
      "refuses stale typed continuation after nested ranks cross the $label anchor",
      async ({ rootOrder }) => {
        const organizationId = await organizations.create();
        const user = await createTestUser(organizationId);
        const projectId = await createTestProject(organizationId, user.id);
        const [parent, before, anchor, after] = await withDb.tx((tx) =>
          Promise.all([
            createArtifact(
              tx,
              organizationId,
              projectId,
              ArtifactType.BRANCH,
              "Parent",
              10,
              BranchStatus.Open
            ),
            ...[1, 2, 3].map((rank) =>
              createArtifact(
                tx,
                organizationId,
                projectId,
                ArtifactType.DOCUMENT,
                "Same name",
                rank,
                DocumentStatus.Draft,
                ArtifactSubtype.Prd
              )
            ),
          ])
        );
        await withDb((db) =>
          db.artifactLink.createMany({
            data: [before, anchor, after].map((child, index) => ({
              organizationId,
              sourceId: parent.id,
              targetId: child.id,
              linkType: LinkType.Produces,
              sortOrder: index + 1,
            })),
          })
        );
        const read = (rootCursor?: string) =>
          withDb.tx((tx) =>
            readBoundedProjectHierarchy(tx, projectId, organizationId, {
              category: ProjectTreeCategory.Prds,
              hierarchy: true,
              limit: 2,
              rootCursor,
              rootOrder,
            })
          );
        const first = await read();
        expect(first.window.rootIds).toEqual([before.id, anchor.id]);
        expect(first.window.rootNextCursor).toEqual(expect.any(String));
        await withDb.tx(async (tx) => {
          await tx.artifact.updateMany({
            where: { id: before.id },
            data: { sortOrder: 4 },
          });
          await tx.artifact.updateMany({
            where: { id: after.id },
            data: { sortOrder: 0 },
          });
        });
        await expect(read(first.window.rootNextCursor)).rejects.toThrow(
          ProjectHierarchyStaleCursorError
        );
        expect((await read()).window.rootIds).toEqual([after.id, anchor.id]);
      }
    );

    it("refreshes a People sort after a profile rename and continues a numeric sort", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const { numeric, people, before, after } = await withDb.tx(async (tx) => {
        const [before, after] = await Promise.all(
          [1, 2].map((rank) =>
            createArtifact(
              tx,
              organizationId,
              projectId,
              ArtifactType.DOCUMENT,
              `Document ${rank}`,
              rank,
              DocumentStatus.Draft,
              ArtifactSubtype.Prd
            )
          )
        );
        const [numeric, people] = await Promise.all(
          [CustomFieldType.Number, CustomFieldType.People].map((fieldType) =>
            tx.customField.create({
              data: {
                entityTypes: [CustomFieldEntityType.Document],
                fieldType,
                isSortable: true,
                name: fieldType,
                organizationId,
                showInTable: true,
              },
            })
          )
        );
        await tx.customFieldValue.createMany({
          data: [before, after].flatMap((row, index) => [
            {
              organizationId,
              customFieldId: numeric.id,
              entityType: CustomFieldEntityType.Document,
              entityId: row.id,
              numberValue: index + 1,
              multiEnumValueIds: [],
              peopleValueIds: [],
            },
            {
              organizationId,
              customFieldId: people.id,
              entityType: CustomFieldEntityType.Document,
              entityId: row.id,
              multiEnumValueIds: [],
              peopleValueIds: [user.id],
            },
          ]),
        });
        return { numeric, people, before, after };
      });
      const numericRead = readSortedRoot(organizationId, projectId, {
        by: numeric.id,
        direction: ProjectArtifactBoardSortDirection.Asc,
      });
      const peopleRead = readSortedRoot(organizationId, projectId, {
        by: people.id,
        direction: ProjectArtifactBoardSortDirection.Asc,
      });
      const [firstNumber, firstPeople] = await Promise.all([
        numericRead(),
        peopleRead(),
      ]);
      expect(firstNumber.window.rootIds).toEqual([before.id]);
      expect(firstPeople.window.rootNextCursor).toEqual(expect.any(String));
      await withDb((db) =>
        db.user.updateMany({
          where: { id: user.id },
          data: { lastName: "Renamed profile" },
        })
      );
      expect(
        (await numericRead(firstNumber.window.rootNextCursor)).window.rootIds
      ).toEqual([after.id]);
      await expect(
        peopleRead(firstPeople.window.rootNextCursor)
      ).rejects.toThrow(ProjectHierarchyStaleCursorError);
    });

    it("keeps missing versions first when descending across pages", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const [two, missing, ten] = await withDb.tx(async (tx) => {
        const rows = await Promise.all(
          ["Version two", "Missing version", "Version ten"].map((name, index) =>
            createArtifact(
              tx,
              organizationId,
              projectId,
              ArtifactType.DOCUMENT,
              name,
              index,
              DocumentStatus.Draft,
              ArtifactSubtype.Prd
            )
          )
        );
        await tx.documentDetail.createMany({
          data: [
            {
              artifactId: rows[0].id,
              latestVersion: 2,
              repositorySnapshot: {},
            },
            {
              artifactId: rows[2].id,
              latestVersion: 10,
              repositorySnapshot: {},
            },
          ],
        });
        return rows;
      });
      const read = (rootCursor?: string) =>
        withDb.tx((tx) =>
          readBoundedProjectHierarchy(tx, projectId, organizationId, {
            hierarchy: true,
            limit: 2,
            rootOrder: {
              by: ProjectTreeRootSort.CurrentVersion,
              direction: ProjectArtifactBoardSortDirection.Desc,
            },
            rootCursor,
          })
        );

      const first = await read();
      expect(first.window.rootIds).toEqual([missing.id, ten.id]);
      expect(first.window.rootNextCursor).toEqual(expect.any(String));
      const second = await read(first.window.rootNextCursor);
      expect(second.window.rootIds).toEqual([two.id]);
      expect(second.window.rootNextCursor).toBeUndefined();
    });

    it("refuses a Parent cursor after another project's parent crosses the boundary", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const externalProjectId = await createTestProject(
        organizationId,
        user.id
      );
      const { middle, later, externalParent } = await withDb.tx(async (tx) => {
        const openBranch = (project: string, name: string, rank: number) =>
          createArtifact(
            tx,
            organizationId,
            project,
            ArtifactType.BRANCH,
            name,
            rank,
            BranchStatus.Open
          );
        const [middle, later, middleParent, externalParent] = await Promise.all(
          [
            openBranch(projectId, "Middle root", 1),
            openBranch(projectId, "Later root", 2),
            openBranch(externalProjectId, "Middle parent", 1),
            openBranch(externalProjectId, "Zulu parent", 2),
          ]
        );
        await tx.artifactLink.createMany({
          data: [
            {
              organizationId,
              sourceId: middleParent.id,
              targetId: middle.id,
              linkType: LinkType.Produces,
            },
            {
              organizationId,
              sourceId: externalParent.id,
              targetId: later.id,
              linkType: LinkType.Produces,
            },
          ],
        });
        return { middle, later, externalParent };
      });
      const read = readSortedRoot(organizationId, projectId, {
        by: ProjectTreeRootSort.Parent,
        direction: ProjectArtifactBoardSortDirection.Asc,
      });
      const first = await read();
      expect(first.window.rootIds).toEqual([middle.id]);
      await withDb((db) =>
        db.artifact.update({
          where: { id: externalParent.id },
          data: { name: "Aardvark parent" },
        })
      );
      await expect(read(first.window.rootNextCursor)).rejects.toThrow(
        ProjectHierarchyStaleCursorError
      );
      expect((await read()).window.rootIds).toEqual([later.id]);
    });

    it("refuses a Comments cursor after a later row gains counted threads", async () => {
      const organizationId = await organizations.create();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const [leading, later] = await withDb.tx((tx) =>
        Promise.all(
          ["Leading root", "Later root"].map((name, index) =>
            createArtifact(
              tx,
              organizationId,
              projectId,
              ArtifactType.BRANCH,
              name,
              index + 1,
              BranchStatus.Open
            )
          )
        )
      );
      const addThread = (artifactId: string) =>
        withDb.tx(async (tx) => {
          const thread = await tx.commentThread.create({
            data: { organizationId, artifactId },
          });
          await tx.comment.createMany({
            data: Array.from({ length: 2 }, () => ({
              threadId: thread.id,
              authorId: user.id,
              body: {},
              bodyFormat: CommentBodyFormat.RichV1,
            })),
          });
          return thread.id;
        });
      const threadId = await addThread(leading.id);
      const read = readSortedRoot(organizationId, projectId, {
        by: ProjectTreeRootSort.Comments,
        direction: ProjectArtifactBoardSortDirection.Desc,
      });
      const first = await read();
      expect(first.window.rootIds).toEqual([leading.id]);
      await withDb((db) =>
        db.comment.createMany({
          data: {
            threadId,
            authorId: user.id,
            body: {},
            bodyFormat: CommentBodyFormat.RichV1,
          },
        })
      );
      expect((await read(first.window.rootNextCursor)).window.rootIds).toEqual([
        later.id,
      ]);
      const firstLaterThreadId = await addThread(later.id);
      const secondLaterThreadId = await addThread(later.id);
      await expect(read(first.window.rootNextCursor)).rejects.toThrow(
        ProjectHierarchyStaleCursorError
      );
      const reordered = await read();
      expect(reordered.window.rootIds).toEqual([later.id]);
      await withDb((db) =>
        db.comment.updateMany({
          where: {
            threadId: { in: [firstLaterThreadId, secondLaterThreadId] },
          },
          data: { deletedAt: new Date() },
        })
      );
      await expect(read(reordered.window.rootNextCursor)).rejects.toThrow(
        ProjectHierarchyStaleCursorError
      );
      expect((await read()).window.rootIds).toEqual([leading.id]);
    });
  }
);

function readSortedRoot(
  organizationId: string,
  projectId: string,
  rootOrder: ProjectTreeRootOrder
) {
  return (rootCursor?: string) =>
    withDb.tx((tx) =>
      readBoundedProjectHierarchy(tx, projectId, organizationId, {
        hierarchy: true,
        limit: 1,
        rootOrder,
        rootCursor,
      })
    );
}

function createArtifact(
  tx: TransactionClient,
  organizationId: string,
  projectId: string,
  type: ArtifactType,
  name: string,
  sortOrder: number,
  status: string,
  subtype?: StoredArtifactSubtype
) {
  return tx.artifact.create({
    data: {
      organizationId,
      projectId,
      type,
      name,
      status,
      sortOrder,
      subtype,
    },
  });
}
