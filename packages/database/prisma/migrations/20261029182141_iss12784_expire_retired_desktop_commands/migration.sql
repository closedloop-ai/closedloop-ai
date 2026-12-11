-- ISS-12784 (PLN-2216 T-5.7): expire DesktopCommand rows for the retired
-- gateway operations.
--
-- The command routes that produced these rows are deleted, and apps/api no
-- longer resolves their paths to operation ids, so a non-terminal row would
-- otherwise be replayed to a reconnecting Desktop. Retired operation ids:
-- update_and_restart, browser_key_revoke, browser_key_approval_request,
-- desktop_security_upgrade, health_check and health_check_repair. Retired paths:
-- the same operations' paths, plus the health-check, version, repos,
-- directories, files/search and git paths (Branch View local included) whose
-- EXACT_OPERATION_IDS / PREFIX_OPERATION_IDS entries were pruned. The GitHub
-- resync nudge (/api/gateway/github/resync-nudge) stays live and is not matched:
-- '/api/gateway/git/%' requires the slash after "git". Paths are compared
-- without their query string, because a stored path can carry one (see
-- packages/api/src/desktop-api-namespace.ts).
--
-- 'path' is a top-level key of request_payload (see
-- 20260522000000_expire_legacy_engineer_desktop_commands). The
-- queued_command_count trigger from 20260901120000_iss8674_queued_command_count
-- decrements each target's counter for every queued row this moves.
--
-- Dry-run:
-- SELECT operation_id, status, COUNT(*)
-- FROM desktop_commands
-- WHERE status IN ('queued', 'accepted', 'running') AND (<predicate below>)
-- GROUP BY 1, 2;

UPDATE desktop_commands
SET
  status      = 'expired',
  finished_at = COALESCE(finished_at, NOW())
WHERE
  status IN ('queued', 'accepted', 'running')
  AND (
    operation_id IN (
      'update_and_restart',
      'browser_key_revoke',
      'browser_key_approval_request',
      'desktop_security_upgrade',
      'health_check',
      'health_check_repair'
    )
    OR split_part(request_payload->>'path', '?', 1) IN (
      '/api/gateway/update-and-restart',
      '/api/gateway/internal/browser-key/revoke',
      '/api/gateway/internal/browser-key/approval-request',
      '/api/gateway/security/upgrade',
      '/api/gateway/health-check',
      '/api/gateway/health-check/repair',
      '/api/gateway/version',
      '/api/gateway/repos',
      '/api/gateway/directories',
      '/api/gateway/files/search',
      '/api/gateway/git'
    )
    OR split_part(request_payload->>'path', '?', 1) LIKE '/api/gateway/git/%'
  );
