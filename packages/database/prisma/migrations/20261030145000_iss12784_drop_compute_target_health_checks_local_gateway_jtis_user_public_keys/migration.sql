-- DropForeignKey
ALTER TABLE "user_public_keys" DROP CONSTRAINT "user_public_keys_user_id_fkey";

-- DropForeignKey
ALTER TABLE "user_public_keys" DROP CONSTRAINT "user_public_keys_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "compute_target_health_checks" DROP CONSTRAINT "compute_target_health_checks_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "compute_target_health_checks" DROP CONSTRAINT "compute_target_health_checks_compute_target_id_fkey";

-- DropTable
DROP TABLE "user_public_keys";

-- DropTable
DROP TABLE "compute_target_health_checks";

-- DropTable
DROP TABLE "local_gateway_challenge_jtis";
