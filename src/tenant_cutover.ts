import { z } from "zod";
import { InfraiClient } from "./infrai_client.ts";
import { InfraiError } from "./infrai_client.ts";

export const tenantCutoverRequestSchema = z.object({
  accountId: z.string().min(1),
  tenantSlug: z.string().min(1).regex(/^[a-z0-9-]+$/),
  apexDomain: z.string().min(1),
  nextTarget: z.string().min(1),
  previousTarget: z.string().min(1),
  migrationTicket: z.string().min(1),
  desiredTtl: z.number().int().min(30).max(300).default(30)
});

export type TenantCutoverRequest = z.infer<typeof tenantCutoverRequestSchema>;

export type TenantCutoverPlan = {
  lifecycle: {
    accountId: string;
    tenantSlug: string;
    stage: "cutover_pending";
    migrationTicket: string;
  };
  zone: {
    apexDomain: string;
    zoneId: string;
  };
  dns: {
    hostname: string;
    record: {
      recordType: "CNAME";
      content: string;
      ttl: number;
    };
    observedRecords: Array<{
      name: string;
      content: string;
      ttl: number | null;
      recordType: string;
    }>;
  };
  rollback: {
    hostname: string;
    previousTarget: string;
    ttl: number;
  };
};

export function buildTenantHostname(input: Pick<TenantCutoverRequest, "tenantSlug" | "apexDomain">): string {
  return `${input.tenantSlug}.${input.apexDomain}`;
}

export function planTenantCutover(input: TenantCutoverRequest, zoneId: string): TenantCutoverPlan {
  const hostname = buildTenantHostname(input);
  return {
    lifecycle: {
      accountId: input.accountId,
      tenantSlug: input.tenantSlug,
      stage: "cutover_pending",
      migrationTicket: input.migrationTicket
    },
    zone: {
      apexDomain: input.apexDomain,
      zoneId
    },
    dns: {
      hostname,
      record: {
        recordType: "CNAME",
        content: input.nextTarget,
        ttl: input.desiredTtl
      },
      observedRecords: []
    },
    rollback: {
      hostname,
      previousTarget: input.previousTarget,
      ttl: input.desiredTtl
    }
  };
}

export async function ensureZoneId(infrai: InfraiClient, input: TenantCutoverRequest): Promise<string> {
  try {
    const existing = await infrai.dns.domain.get({ domain: input.apexDomain });
    if (typeof existing.zone_id === "string" && existing.zone_id.trim().length > 0) {
      return existing.zone_id;
    }
  } catch (error) {
    if (!(error instanceof InfraiError) || error.status !== 404) {
      throw error;
    }
  }

  const created = await infrai.dns.domain.add({
    domain: input.apexDomain,
    account_id: input.accountId,
    metadata: { migration_ticket: input.migrationTicket }
  });
  if (typeof created.zone_id !== "string" || created.zone_id.trim().length === 0) {
    throw new Error("Infrai domain creation returned an empty zone_id");
  }
  return created.zone_id;
}

export async function onboardTenantHostname(infrai: InfraiClient, rawInput: unknown): Promise<TenantCutoverPlan> {
  const input = tenantCutoverRequestSchema.parse(rawInput);
  const zoneId = await ensureZoneId(infrai, input);
  const plan = planTenantCutover(input, zoneId);

  await infrai.dns.record.upsert({
    zone_id: zoneId,
    record_type: plan.dns.record.recordType,
    name: plan.dns.hostname,
    content: plan.dns.record.content,
    ttl: plan.dns.record.ttl,
    metadata: {
      migration_ticket: input.migrationTicket,
      account_id: input.accountId
    }
  });

  const listed = await infrai.dns.record.list({ zone_id: zoneId });
  const records = Array.isArray(listed) ? listed : listed.records || [];

  plan.dns.observedRecords = records
    .filter((record) => record.name === plan.dns.hostname)
    .map((record) => ({
      name: record.name || "",
      content: record.content || "",
      ttl: typeof record.ttl === "number" ? record.ttl : null,
      recordType: record.record_type || ""
    }));

  return plan;
}
