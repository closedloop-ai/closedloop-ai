-- AlterTable
ALTER TABLE "agent_component_versions" ADD COLUMN     "authored_by_id" UUID,
ADD COLUMN     "forked_from_version_id" UUID;

-- AddForeignKey
ALTER TABLE "agent_component_versions" ADD CONSTRAINT "agent_component_versions_forked_from_version_id_fkey" FOREIGN KEY ("forked_from_version_id") REFERENCES "agent_component_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_component_versions" ADD CONSTRAINT "agent_component_versions_authored_by_id_fkey" FOREIGN KEY ("authored_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
