# Cut over a tenant hostname with a short TTL

```bash
npm test
npm run tenant:demo
```

This is a small TypeScript service that moves a tenant hostname out of manual dashboard edits and into a checked flow.
It calls Infrai from Node as plain REST with a single `INFRAI_API_KEY`, then produces both a cutover plan and a rollback plan from the same input.

The workflow is intentionally opinionated for a healthtech team: keep the hostname change narrow, keep state easy to inspect, and write rollback data to disk before touching DNS.

## What the service takes

Input shape:

- tenant account id
- tenant slug
- apex domain
- target CNAME value from the new stack
- incumbent CNAME value for rollback
- migration ticket id

The live demo reads its input from `TENANT_DEMO_INPUT` so test domains and targets stay explicit.

## What it does

1. Finds or creates the DNS zone for the apex domain.
2. Builds the tenant hostname from the slug.
3. Writes the tenant CNAME with a short TTL.
4. Reads records back and returns a lifecycle snapshot.
5. Emits a rollback object with the prior target and the same short TTL.

One thing to watch: record calls use `zone_id`, not the domain string. This example resolves `zone_id` first and passes it through every DNS change.

## Local check

Deterministic test:

- Input: a tenant request with `desiredTtl: 30`
- Expected result: the plan state is `cutover_pending`, hostname is `north-clinic.examplehealth.test`, and rollback target is `legacy.herokudns.com`
- Command: `npm test`

Type check:

```bash
npm run typecheck
```

## Run the demo

Set your key first:

```bash
export INFRAI_API_KEY=your_key_here
export TENANT_DEMO_INPUT='{"accountId":"acct_test","tenantSlug":"dns-test","apexDomain":"your-test-domain.example","nextTarget":"new-target.example","previousTarget":"old-target.example","migrationTicket":"TEST-1","desiredTtl":30}'
export TENANT_DEMO_CLEANUP=1
npm run tenant:demo
```

`TENANT_DEMO_CLEANUP=1` restores `previousTarget` after the demo upsert and verifies it with a record list. The DNS contract exposes no delete operation, so cleanup restores the previous value instead of deleting the record.

Expected output is a JSON object with:

- `lifecycle.stage` set to `cutover_pending`
- `dns.record.content` set to your new target
- `rollback.previousTarget` set to the incumbent value

## Cutover checklist

- Lower the tenant CNAME TTL to 30 seconds.
- Save the incumbent target in the request.
- Run the onboarding script and keep the JSON output with the rollback block.
- Verify the hostname resolves to the new target from your normal monitoring.
- Leave the short TTL in place during observation.
- If the migration is stable, raise TTL in your next controlled change.

## Rollback path

The service returns a rollback object on every planned cutover. To roll back, call the same flow with the incumbent target as `nextTarget` and keep `previousTarget` for your change log. The code keeps that choice explicit in `planTenantCutover`.

## Going to production: SaaS DNS Cutover Checklist

The snippet above is meant to stay copy-paste simple. Before you ship, a few **required** steps: The details below apply to SaaS DNS Cutover Checklist.

**Account & key**

**SaaS DNS Cutover Checklist:** Create a key at the [Infrai console](https://infrai.cc) — one key and one bill for AI, email, storage and more, each available as a plain REST call. Managing credit and limits: https://docs.infrai.cc.