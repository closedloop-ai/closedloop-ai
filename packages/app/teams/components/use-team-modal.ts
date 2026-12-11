"use client";

import type { GitHubRepository } from "@repo/api/src/types/github";
import {
  type TeamMember,
  type TeamRepository,
  type TeamRepositoryRepoSummary,
  TeamRole,
  type TeamWithCounts,
} from "@repo/api/src/types/teams";
import type { BasicUser, User } from "@repo/api/src/types/user";
import {
  useAddTeamMember,
  useAddTeamRepository,
  useCreateTeam,
  useDeleteTeam,
  useRemoveTeamMember,
  useRemoveTeamRepository,
  useTeamMembers,
  useTeamRepositories,
  useUpdateTeam,
  useUpdateTeamMemberRole,
  useUpdateTeamRepository,
} from "@repo/app/teams/hooks/use-teams";
import {
  useCurrentUser,
  useOrganizationUsers,
} from "@repo/app/users/hooks/use-users";
import { useEffect, useMemo, useRef, useState } from "react";

export const TeamModalTab = {
  Members: "members",
  Repositories: "repositories",
} as const;
export type TeamModalTab = (typeof TeamModalTab)[keyof typeof TeamModalTab];

export type TeamMemberDraft = {
  draftId: string;
  teamMemberId: string | null;
  userId: string;
  role: TeamRole;
  user: BasicUser;
};

export type TeamRepositoryDraftRepo = Omit<
  TeamRepositoryRepoSummary,
  "installationId"
>;

export type TeamRepositoryDraft = {
  draftId: string;
  teamRepositoryId: string | null;
  installationRepositoryId: string;
  isDefaultSelected: boolean;
  isPrimary: boolean;
  repository: TeamRepositoryDraftRepo;
};

export type UseTeamModalArgs = {
  onCreated?: (team: TeamWithCounts) => void;
  team?: TeamWithCounts;
  onSuccess?: () => void;
  onClose: () => void;
};

export type TeamModalState = ReturnType<typeof useTeamModal>;

export function useTeamModal({
  team,
  onSuccess,
  onClose,
  onCreated,
}: UseTeamModalArgs) {
  const isEditMode = !!team;
  const [createdTeam, setCreatedTeam] = useState<TeamWithCounts | null>(null);
  const appliedCreateMembers = useRef(new Map<string, TeamRole>());
  const dialogIsCurrent = useRef(true);
  useEffect(() => {
    dialogIsCurrent.current = true;
    return () => {
      dialogIsCurrent.current = false;
    };
  }, []);

  const [name, setName] = useState(team?.name || "");
  const [error, setError] = useState<string | null>(null);

  const [selectedUserId, setSelectedUserId] = useState<string>("");
  const [selectedRole, setSelectedRole] = useState<TeamRole>(TeamRole.Member);

  const [showDeleteDialog, setShowDeleteDialog] = useState(false);

  const [activeTab, setActiveTab] = useState<TeamModalTab>(
    TeamModalTab.Members
  );

  const [memberDrafts, setMemberDrafts] = useState<TeamMemberDraft[] | null>(
    null
  );
  const [repoDrafts, setRepoDrafts] = useState<TeamRepositoryDraft[] | null>(
    null
  );
  const [isApplyingChanges, setIsApplyingChanges] = useState(false);

  const {
    data: currentUser,
    errorUpdatedAt: currentUserErrorUpdatedAt,
    isPending: isCurrentUserPending,
    refetch: refetchCurrentUser,
  } = useCurrentUser();
  const {
    data: orgUsers = [],
    isPending: orgUsersPending,
    isLoading: loadingUsers,
    isLoadingError: usersUnavailable = false,
    error: usersError,
  } = useOrganizationUsers();
  const {
    data: members = [],
    isPending: loadingMembers,
    isLoadingError: membersUnavailable = false,
  } = useTeamMembers(team?.id ?? "", { enabled: isEditMode && !!team?.id });

  const showRepositoriesTab = isEditMode;
  const repoQueryEnabled =
    isEditMode && !!team?.id && activeTab === TeamModalTab.Repositories;

  const {
    data: configuredRepos = [],
    isPending: loadingConfiguredRepos,
    isLoadingError: configuredReposUnavailable = false,
  } = useTeamRepositories(team?.id ?? "", { enabled: repoQueryEnabled });

  const createTeamMutation = useCreateTeam();
  const updateTeamMutation = useUpdateTeam();
  const deleteTeamMutation = useDeleteTeam();
  const addMemberMutation = useAddTeamMember();
  const removeMemberMutation = useRemoveTeamMember();
  const updateRoleMutation = useUpdateTeamMemberRole();
  const addRepoMutation = useAddTeamRepository();
  const updateRepoMutation = useUpdateTeamRepository();
  const removeRepoMutation = useRemoveTeamRepository();

  useEffect(() => {
    if (memberDrafts !== null) {
      return;
    }
    if (isEditMode) {
      if (!(loadingMembers || membersUnavailable)) {
        setMemberDrafts(mapMembersToDrafts(members));
      }
      return;
    }
    if (!currentUser) {
      return;
    }
    setMemberDrafts([seedCurrentUserDraft(currentUser)]);
  }, [
    currentUser,
    isEditMode,
    loadingMembers,
    members,
    memberDrafts,
    membersUnavailable,
  ]);

  useEffect(() => {
    if (!repoQueryEnabled) {
      return;
    }
    if (loadingConfiguredRepos || configuredReposUnavailable) {
      return;
    }
    if (repoDrafts !== null) {
      return;
    }
    setRepoDrafts(mapConfiguredToDrafts(configuredRepos));
  }, [
    configuredRepos,
    configuredReposUnavailable,
    loadingConfiguredRepos,
    repoDrafts,
    repoQueryEnabled,
  ]);

  const availableUsers = useMemo<User[]>(() => {
    const stagedUserIds = new Set((memberDrafts ?? []).map((d) => d.userId));
    return orgUsers.filter((u) => !stagedUserIds.has(u.id));
  }, [memberDrafts, orgUsers]);

  const isCurrentUserTeamAdmin = useMemo(() => {
    if (!(isEditMode && currentUser)) {
      return false;
    }
    const member = members.find((m) => m.userId === currentUser.id);
    return member?.role === TeamRole.Owner || member?.role === TeamRole.Admin;
  }, [currentUser, isEditMode, members]);

  const canManageMembers = !isEditMode || isCurrentUserTeamAdmin;

  const memberDiff = useMemo(() => {
    if (!isEditMode) {
      return null;
    }
    if (memberDrafts === null) {
      return null;
    }
    return diffMemberDrafts(memberDrafts, members);
  }, [isEditMode, memberDrafts, members]);

  const repoDiff = useMemo(() => {
    if (repoDrafts === null) {
      return null;
    }
    return diffRepoDrafts(repoDrafts, configuredRepos);
  }, [configuredRepos, repoDrafts]);

  const hasNameChange =
    name.trim() !== (team?.name ?? "").trim() && name.trim().length > 0;
  const hasMemberChanges =
    isEditMode && memberDiff !== null && hasAnyDiff(memberDiff);
  const hasRepoChanges =
    isEditMode && repoDiff !== null && hasAnyDiff(repoDiff);

  const handleAddMember = () => {
    if (!selectedUserId) {
      return;
    }
    if (memberDrafts === null) {
      return;
    }
    const user = orgUsers.find((u) => u.id === selectedUserId);
    if (!user) {
      return;
    }
    setMemberDrafts((prev) => {
      const next: TeamMemberDraft = {
        draftId: `new:${user.id}`,
        teamMemberId: null,
        userId: user.id,
        role: selectedRole,
        user: userToBasicUser(user),
      };
      return prev ? [...prev, next] : [next];
    });
    setSelectedUserId("");
    setSelectedRole(TeamRole.Member);
  };

  const stageRemoveMember = (draftId: string) => {
    setMemberDrafts((prev) =>
      prev ? prev.filter((d) => d.draftId !== draftId) : prev
    );
  };

  const stageMemberRoleChange = (draftId: string, role: TeamRole) => {
    setMemberDrafts((prev) =>
      prev
        ? prev.map((d) => (d.draftId === draftId ? { ...d, role } : d))
        : prev
    );
  };

  const stageAddRepo = (repo: GitHubRepository) => {
    if (repoDrafts === null) {
      return;
    }
    setRepoDrafts((prev) => {
      const next: TeamRepositoryDraft = {
        draftId: `new:${repo.id}`,
        teamRepositoryId: null,
        installationRepositoryId: repo.id,
        isDefaultSelected: false,
        isPrimary: false,
        repository: githubRepoToSummary(repo),
      };
      return prev ? [...prev, next] : [next];
    });
  };

  const stageRemoveRepo = (draftId: string) => {
    setRepoDrafts((prev) =>
      prev ? prev.filter((d) => d.draftId !== draftId) : prev
    );
  };

  const stageToggleDefault = (draftId: string, value: boolean) => {
    setRepoDrafts((prev) => {
      if (!prev) {
        return prev;
      }
      return prev.map((d) => {
        if (d.draftId !== draftId) {
          return d;
        }
        return {
          ...d,
          isDefaultSelected: value,
          isPrimary: value ? d.isPrimary : false,
        };
      });
    });
  };

  const stageSetPrimary = (draftId: string) => {
    setRepoDrafts((prev) => {
      if (!prev) {
        return prev;
      }
      return prev.map((d) => {
        if (d.draftId === draftId) {
          return { ...d, isPrimary: true, isDefaultSelected: true };
        }
        return d.isPrimary ? { ...d, isPrimary: false } : d;
      });
    });
  };

  const handleClose = onClose;

  const applyMemberChanges = async (teamId: string) => {
    if (memberDiff === null) {
      return;
    }
    for (const orig of memberDiff.toRemove) {
      if (!dialogIsCurrent.current) {
        return;
      }
      await removeMemberMutation.mutateAsync({
        teamId,
        userId: orig.userId,
      });
    }
    for (const draft of memberDiff.toAdd) {
      if (!dialogIsCurrent.current) {
        return;
      }
      await addMemberMutation.mutateAsync({
        teamId,
        userId: draft.userId,
        role: draft.role,
      });
    }
    for (const draft of memberDiff.toUpdate) {
      if (!dialogIsCurrent.current) {
        return;
      }
      await updateRoleMutation.mutateAsync({
        teamId,
        userId: draft.userId,
        role: draft.role,
      });
    }
  };

  const applyRepoChanges = async (teamId: string) => {
    if (repoDiff === null) {
      return;
    }
    for (const orig of repoDiff.toRemove) {
      if (!dialogIsCurrent.current) {
        return;
      }
      await removeRepoMutation.mutateAsync({
        teamId,
        teamRepositoryId: orig.id,
      });
    }
    for (const draft of repoDiff.toAdd) {
      if (!dialogIsCurrent.current) {
        return;
      }
      await addRepoMutation.mutateAsync({
        teamId,
        input: {
          installationRepositoryId: draft.installationRepositoryId,
          isDefaultSelected: draft.isDefaultSelected,
          isPrimary: draft.isPrimary,
        },
      });
    }
    for (const draft of repoDiff.toUpdate) {
      if (!dialogIsCurrent.current) {
        return;
      }
      if (!draft.teamRepositoryId) {
        continue;
      }
      await updateRepoMutation.mutateAsync({
        teamId,
        teamRepositoryId: draft.teamRepositoryId,
        input: {
          isDefaultSelected: draft.isDefaultSelected,
          isPrimary: draft.isPrimary,
        },
      });
    }
  };

  const finishEditSave = async (teamId: string) => {
    if (!dialogIsCurrent.current) {
      return;
    }
    setIsApplyingChanges(true);
    try {
      await applyMemberChanges(teamId);
      await applyRepoChanges(teamId);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save team changes."
      );
      return;
    } finally {
      setIsApplyingChanges(false);
    }
    if (dialogIsCurrent.current) {
      handleClose();
      onSuccess?.();
    }
  };

  const handleSubmit = (e: React.SubmitEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      return;
    }
    setError(null);
    if (isEditMode && team) {
      handleEditSubmit(team.id);
    } else {
      handleCreateSubmit();
    }
  };

  const handleEditSubmit = (teamId: string) => {
    if (hasNameChange) {
      updateTeamMutation.mutate(
        { id: teamId, input: { name: name.trim() } },
        {
          onSuccess: () => {
            finishEditSave(teamId);
          },
          onError: (err) =>
            setError(
              err instanceof Error
                ? err.message
                : "Failed to save team changes."
            ),
        }
      );
    } else {
      finishEditSave(teamId);
    }
  };

  const removeCreatedMembers = async (
    teamId: string,
    additions: TeamMemberDraft[]
  ) => {
    const desired = new Set(additions.map((draft) => draft.userId));
    for (const userId of appliedCreateMembers.current.keys()) {
      if (!dialogIsCurrent.current) {
        return;
      }
      if (!desired.has(userId)) {
        await removeMemberMutation.mutateAsync({ teamId, userId });
        appliedCreateMembers.current.delete(userId);
      }
    }
  };

  const applyCreatedMembers = async (
    teamId: string,
    additions: TeamMemberDraft[]
  ) => {
    for (const draft of additions) {
      if (!dialogIsCurrent.current) {
        return;
      }
      const appliedRole = appliedCreateMembers.current.get(draft.userId);
      if (appliedRole === draft.role) {
        continue;
      }
      const input = { teamId, userId: draft.userId, role: draft.role };
      if (appliedRole) {
        await updateRoleMutation.mutateAsync(input);
      } else {
        await addMemberMutation.mutateAsync(input);
      }
      appliedCreateMembers.current.set(draft.userId, draft.role);
    }
  };

  const finishCreateSave = async (newTeam: TeamWithCounts) => {
    if (!dialogIsCurrent.current) {
      return;
    }
    setIsApplyingChanges(true);
    try {
      const additions = (memberDrafts ?? []).filter(
        (draft) => draft.userId !== currentUser?.id
      );
      await removeCreatedMembers(newTeam.id, additions);
      await applyCreatedMembers(newTeam.id, additions);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save team changes."
      );
      return;
    } finally {
      setIsApplyingChanges(false);
    }
    if (dialogIsCurrent.current) {
      onCreated?.(newTeam);
      handleClose();
      onSuccess?.();
    }
  };

  const handleCreateSubmit = () => {
    if (createdTeam) {
      if (createdTeam.name === name.trim()) {
        finishCreateSave(createdTeam);
      } else {
        updateTeamMutation.mutate(
          { id: createdTeam.id, input: { name: name.trim() } },
          {
            onSuccess: () => {
              const renamed = { ...createdTeam, name: name.trim() };
              setCreatedTeam(renamed);
              finishCreateSave(renamed);
            },
            onError: (err) =>
              setError(
                err instanceof Error
                  ? err.message
                  : "Failed to save team changes."
              ),
          }
        );
      }
      return;
    }
    createTeamMutation.mutate(
      { name: name.trim() },
      {
        onSuccess: (newTeam) => {
          if (!dialogIsCurrent.current) {
            return;
          }
          setCreatedTeam(newTeam);
          finishCreateSave(newTeam);
        },
        onError: (err) =>
          setError(
            err instanceof Error ? err.message : "Failed to save team changes."
          ),
      }
    );
  };

  const handleDeleteTeam = (): Promise<boolean> => {
    if (!team) {
      return Promise.resolve(false);
    }
    deleteTeamMutation.mutate(team.id, {
      onSuccess: () => {
        if (!dialogIsCurrent.current) {
          return;
        }
        setShowDeleteDialog(false);
        handleClose();
        onSuccess?.();
      },
    });
    return Promise.resolve(false);
  };

  const isSubmitting =
    createTeamMutation.isPending ||
    updateTeamMutation.isPending ||
    isApplyingChanges;
  const isDeleting = deleteTeamMutation.isPending;
  const isCreateOwnerRetrying =
    !isEditMode && isCurrentUserPending && currentUserErrorUpdatedAt > 0;
  const isCreateOwnerPending =
    !isEditMode && isCurrentUserPending && !isCreateOwnerRetrying;
  const isCreateOwnerUnavailable =
    isCreateOwnerRetrying ||
    !(isEditMode || isCurrentUserPending || currentUser);
  const retryCreateOwner = () => {
    refetchCurrentUser();
  };
  const isEditMembersUnavailable = isEditMode && membersUnavailable;

  const hasUnsavedChanges = isEditMode
    ? hasNameChange || hasMemberChanges || hasRepoChanges
    : !!name.trim();
  const disableSubmit =
    isSubmitting ||
    !name.trim() ||
    isCreateOwnerPending ||
    isCreateOwnerUnavailable ||
    !hasUnsavedChanges;

  return {
    handleClose,

    isEditMode,
    team,

    name,
    setName,
    error,

    selectedUserId,
    setSelectedUserId,
    selectedRole,
    setSelectedRole,

    activeTab,
    setActiveTab,
    showRepositoriesTab,

    showDeleteDialog,
    setShowDeleteDialog,

    currentUser,
    loadingMembers,
    loadingUsers,

    memberDrafts,
    availableUsers,
    isCurrentUserTeamAdmin,
    canManageMembers,
    isCreateOwnerPending,
    isCreateOwnerRetrying,
    isCreateOwnerUnavailable,
    isEditMembersUnavailable,
    retryCreateOwner,
    usersUnavailable,
    usersError,
    orgUsersPending,
    isSubmitting,
    isDeleting,
    disableSubmit,
    hasUnsavedChanges,
    handleAddMember,
    stageRemoveMember,
    stageMemberRoleChange,

    configuredRepos,
    configuredReposUnavailable,
    loadingConfiguredRepos,
    repoDrafts,
    stageAddRepo,
    stageRemoveRepo,
    stageToggleDefault,
    stageSetPrimary,

    handleSubmit,
    handleDeleteTeam,
  };
}

type MemberDiff = {
  toRemove: TeamMember[];
  toAdd: TeamMemberDraft[];
  toUpdate: TeamMemberDraft[];
};

type RepoDiff = {
  toRemove: TeamRepository[];
  toAdd: TeamRepositoryDraft[];
  toUpdate: TeamRepositoryDraft[];
};

function mapMembersToDrafts(members: TeamMember[]): TeamMemberDraft[] {
  return members.map((m) => ({
    draftId: m.id,
    teamMemberId: m.id,
    userId: m.userId,
    role: m.role,
    user: m.user,
  }));
}

function seedCurrentUserDraft(user: User): TeamMemberDraft {
  return {
    draftId: `seed:${user.id}`,
    teamMemberId: null,
    userId: user.id,
    role: TeamRole.Owner,
    user: userToBasicUser(user),
  };
}

function userToBasicUser(user: User): BasicUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    avatarUrl: user.avatarUrl,
  };
}

function diffMemberDrafts(
  drafts: TeamMemberDraft[],
  original: TeamMember[]
): MemberDiff {
  const persistedDraftIds = new Set(
    drafts.filter((d) => d.teamMemberId !== null).map((d) => d.teamMemberId)
  );
  const originalById = new Map(original.map((m) => [m.id, m]));

  const toRemove = original.filter((m) => !persistedDraftIds.has(m.id));
  const toAdd = drafts.filter((d) => d.teamMemberId === null);
  const toUpdate = drafts.filter((d) => {
    if (!d.teamMemberId) {
      return false;
    }
    const orig = originalById.get(d.teamMemberId);
    return !!orig && orig.role !== d.role;
  });

  return { toRemove, toAdd, toUpdate };
}

function mapConfiguredToDrafts(
  configured: TeamRepository[]
): TeamRepositoryDraft[] {
  return configured.map((c) => ({
    draftId: c.id,
    teamRepositoryId: c.id,
    installationRepositoryId: c.installationRepositoryId,
    isDefaultSelected: c.isDefaultSelected,
    isPrimary: c.isPrimary,
    repository: c.repository,
  }));
}

function diffRepoDrafts(
  drafts: TeamRepositoryDraft[],
  configured: TeamRepository[]
): RepoDiff {
  const persistedDraftIds = new Set(
    drafts
      .filter((d) => d.teamRepositoryId !== null)
      .map((d) => d.teamRepositoryId)
  );
  const configuredById = new Map(configured.map((c) => [c.id, c]));

  const toRemove = configured.filter((c) => !persistedDraftIds.has(c.id));
  const toAdd = drafts.filter((d) => d.teamRepositoryId === null);
  const toUpdate = drafts.filter((d) => {
    if (!d.teamRepositoryId) {
      return false;
    }
    const orig = configuredById.get(d.teamRepositoryId);
    if (!orig) {
      return false;
    }
    return (
      orig.isDefaultSelected !== d.isDefaultSelected ||
      orig.isPrimary !== d.isPrimary
    );
  });

  return { toRemove, toAdd, toUpdate };
}

function hasAnyDiff(diff: {
  toRemove: unknown[];
  toAdd: unknown[];
  toUpdate: unknown[];
}): boolean {
  return (
    diff.toRemove.length > 0 ||
    diff.toAdd.length > 0 ||
    diff.toUpdate.length > 0
  );
}

function githubRepoToSummary(repo: GitHubRepository): TeamRepositoryDraftRepo {
  return {
    id: repo.id,
    githubRepoId: repo.githubRepoId,
    fullName: repo.fullName,
    name: repo.name,
    owner: repo.owner,
    private: repo.private,
  };
}
