import test from "node:test";
import assert from "node:assert/strict";
import { planTenantCutover, tenantCutoverRequestSchema, onboardTenantHostname } from "./tenant_cutover.ts";
import { InfraiClient } from "./infrai_client.ts";

test("planTenantCutover keeps short TTL and rollback target", () => {
  const input = tenantCutoverRequestSchema.parse({
    accountId: "acct_health_204",
    tenantSlug: "north-clinic",
    apexDomain: "examplehealth.test",
    nextTarget: "migrated.app.host.example",
    previousTarget: "legacy.herokudns.com",
    migrationTicket: "MIG-4821",
    desiredTtl: 30
  });

  const plan = planTenantCutover(input, "zone_123");

  assert.equal(plan.lifecycle.stage, "cutover_pending");
  assert.equal(plan.dns.hostname, "north-clinic.examplehealth.test");
  assert.equal(plan.rollback.previousTarget, "legacy.herokudns.com");
  assert.equal(plan.dns.record.ttl, 30);
});

test("onboardTenantHostname sends zone_id to DNS record operations", async () => {
  const calls: Array<{ url: string; method: string; body: string | undefined }> = [];

  const fetchMock: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method || "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ url, method, body });

    if (url.includes("/dns/domain/get")) {
      return new Response(JSON.stringify({ ok: true, data: { zone_id: "zone_123", domain: "examplehealth.test" } }), { status: 200 });
    }

    if (url.includes("/dns/record/upsert")) {
      return new Response(JSON.stringify({ ok: true, data: { zone_id: "zone_123", record_type: "CNAME", name: "north-clinic.examplehealth.test", content: "migrated.app.host.example", ttl: 30 } }), { status: 200 });
    }

    if (url.includes("/dns/record/list")) {
      return new Response(JSON.stringify({ ok: true, data: [{ zone_id: "zone_123", record_type: "CNAME", name: "north-clinic.examplehealth.test", content: "migrated.app.host.example", ttl: 30 }] }), { status: 200 });
    }

    return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 });
  };

  const infrai = new InfraiClient("test-key", fetchMock);
  const result = await onboardTenantHostname(infrai, {
    accountId: "acct_health_204",
    tenantSlug: "north-clinic",
    apexDomain: "examplehealth.test",
    nextTarget: "migrated.app.host.example",
    previousTarget: "legacy.herokudns.com",
    migrationTicket: "MIG-4821",
    desiredTtl: 30
  });

  const upsertCall = calls.find((call) => call.url.includes("/dns/record/upsert"));
  assert.ok(upsertCall);
  assert.equal(upsertCall?.method, "PUT");
  assert.match(upsertCall?.body || "", /"zone_id":"zone_123"/);
  assert.equal(result.zone.zoneId, "zone_123");
  assert.equal(result.dns.observedRecords[0]?.content, "migrated.app.host.example");
});
