import { createInfraiFromEnv } from "./infrai_client.ts";
import { onboardTenantHostname } from "./tenant_cutover.ts";

const infrai = createInfraiFromEnv();

const inputJson = process.env.TENANT_DEMO_INPUT;
if (!inputJson) {
  throw new Error("TENANT_DEMO_INPUT is required; provide the DNS test input as JSON");
}

const input: unknown = JSON.parse(inputJson);

const result = await onboardTenantHostname(infrai, input);
console.log(JSON.stringify(result, null, 2));

if (process.env.TENANT_DEMO_CLEANUP === "1") {
  const cleanupInput = result.rollback;
  await infrai.dns.record.upsert({
    zone_id: result.zone.zoneId,
    record_type: result.dns.record.recordType,
    name: cleanupInput.hostname,
    content: cleanupInput.previousTarget,
    ttl: cleanupInput.ttl,
    metadata: { cleanup: true, migration_ticket: result.lifecycle.migrationTicket }
  });

  const listed = await infrai.dns.record.list({ zone_id: result.zone.zoneId });
  const records = Array.isArray(listed) ? listed : listed.records || [];
  const restored = records.some((record) =>
    record.name === cleanupInput.hostname &&
    record.record_type === result.dns.record.recordType &&
    record.content === cleanupInput.previousTarget
  );
  if (!restored) {
    throw new Error("DNS cleanup could not be verified");
  }
  console.log(JSON.stringify({ cleanup: "restored", hostname: cleanupInput.hostname }));
}
