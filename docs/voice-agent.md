# Code-managed Vapi agent

Vapi owns the entire voice layer: the provided phone number, transcription, model execution, speech, interruption handling, and call orchestration. Hono exposes one authenticated endpoint at `POST /webhook/vapi` for assistant selection, the exact three application tools, and end-of-call reports.

## Source of truth

- `src/lib/tools/index.ts` is the only tool registry.
- `src/lib/vapi/agent-config.ts` contains the prompt and shared assistant settings.
- `src/lib/vapi/gitops-resources.ts` generates Vapi function definitions directly from each tool's Zod schema.
- `vapi/resources/insure-guide/` contains the dev/prod resources consumed by the vendored official Vapi GitOps engine.
- `vapi/runtime-bindings.json` maps the code resource names to deployed assistant UUIDs.

The only exposed tools are:

- `rag_lookup`
- `fillField`
- `searchForm`

Form IDs, field keys, labels, types, validation, and options come from Supabase. The agent must call `searchForm` before `fillField`; it has no default or hardcoded form.

## 1. Configure Vapi and the webhook

Copy the example environment:

```bash
cp .env.example .env
openssl rand -hex 32
```

Put the generated value in `VAPI_WEBHOOK_TOKEN`. In Vapi, create a Custom Credential that sends:

```text
Authorization: Bearer <the same VAPI_WEBHOOK_TOKEN>
```

Set `VAPI_SERVER_CREDENTIAL_ID` to that credential's UUID. Set the public HTTPS origin serving Hono in `VAPI_PUBLIC_BASE_URL`; resources append `/webhook/vapi` automatically.

For local development, expose Hono's port 3001 with an HTTPS tunnel and use that origin:

```bash
ngrok http 3001
```

Vapi control-plane commands require `VAPI_API_KEY`. The running Hono webhook
does not use that key; it authenticates incoming requests with
`VAPI_WEBHOOK_TOKEN`.

Apply the database migrations before handling calls:

```bash
supabase db push
```

The Vapi call metadata migration adds the idempotent report metadata column used by the webhook.

## 2. Install and validate

The repository vendors the official Vapi GitOps project under `vapi/` so its behavior is pinned and reviewable.

```bash
bun install
npm ci --prefix vapi --omit=optional
bun run typecheck
bun run test
bun run vapi:validate
```

`--omit=optional` avoids installing the GitOps CLI's optional microphone and speaker packages; they are not needed for configuration management.

## 3. Pull the existing assistant baseline

Before making the repository authoritative, pull the current organization:

```bash
bun run vapi:pull
```

This local-first pull writes the remote resources without overwriting locally modified files. Review the pulled assistant's model, voice, transcriber, and call settings against `src/lib/vapi/agent-config.ts`. Preserve any working settings you want as code, then validate again. Pulling requires the API key and cannot be completed without access to the Vapi organization. Use `bun run vapi:pull -- --bootstrap` only when you intentionally want a state-only refresh.

Do not commit `.env` or GitOps drift snapshots. The Vapi state file contains resource IDs rather than credentials and is the GitOps mapping used for apply and rollback.

## 4. Preview and apply

```bash
bun run vapi:plan
bun run vapi:apply:dev
bun run vapi:bindings
```

The first creation of new resource files may trigger the official GitOps orphan-safety gate. Review every proposed creation and pass the upstream approval flag only for the reviewed first apply; the wrapper intentionally never bypasses this gate automatically.

Production is separate:

```bash
bun run vapi:plan
bun run vapi:apply:prod
bun run vapi:bindings
```

Use a protected CI environment for production approval. The API can also use `VAPI_DEV_ASSISTANT_ID` and `VAPI_PROD_ASSISTANT_ID` as direct deployment-time overrides.

In GitHub, configure `vapi-readonly`, `vapi-dev`, and `vapi-prod` environments.
Protect `vapi-readonly` before allowing a pull request to use the Vapi API key,
and require reviewers for `vapi-prod`. Store `VAPI_API_KEY` as an environment
secret and the non-secret URLs, slug, and credential ID as environment
variables.

## 5. Start or deploy Hono

```bash
bun run dev
curl http://127.0.0.1:3001/health
```

For production, set `NODE_ENV=production` and run `bun run start` under the
process manager or application host you normally use. Vapi is the sole voice
runtime.

## 6. Bind the Vapi-provided number

Set `VAPI_PHONE_NUMBER_ID` to the existing Vapi-provided number. Preview the idempotent change:

```bash
bun run vapi:bind-phone
```

The command verifies the number is Vapi-managed, optionally checks `VAPI_ORG_ID`, shows the current and desired server settings, and makes no change by default. Apply only after reviewing the diff:

```bash
bun run vapi:bind-phone:apply
```

The binding sets the number's server URL and Custom Credential and clears `assistantId` so each incoming call uses the webhook's `assistant-request` selection. It never buys, imports, replaces, or deletes a number.

## 7. Test

```bash
bun run vapi:smoke
```

The smoke command verifies that the deployed assistant contains exactly the registry's three tool names and checks Hono health when a public base URL is configured.

Then call the Vapi-provided number and verify:

1. A partial form name finds database-backed results.
2. Ambiguous matches cause a clarification question.
3. Returned field labels are used in the conversation.
4. A confirmed value is saved to a draft submission.
5. A second value reuses the same draft.
6. A correction overwrites the existing field value.
7. Unknown forms, fields, tool names, and caller-crossing writes are rejected.

## Events and authentication

`POST /webhook/vapi` accepts:

- `assistant-request`: selects the code-managed dev/prod assistant and supplies bounded caller history.
- `tool-calls`: validates the event and Zod arguments, constructs trusted caller context from the Vapi call, executes the registry entry, and returns Vapi's correlated `results`.
- `end-of-call-report`: upserts Vapi's call summary and metadata by call ID.

All requests require the Custom Credential bearer token. Caller identity is never accepted from model-generated tool arguments.

## Drift, audit, and rollback

```bash
bun run vapi:audit
bun run vapi:plan
bun run vapi:rollback -- --list
bun run vapi:rollback -- --to <ISO-timestamp>
```

CI validates TypeScript, the exact tool list, generated schemas, and GitOps resources. With Vapi secrets configured, it also performs a read-only remote plan and audit. Rollback uses the official GitOps snapshot flow; for a source rollback, revert the Git commit, preview, and apply the previous stage resource.

For the day-to-day prompt and tool workflow, see
[Updating Vapi from code](./updating-vapi.md).
