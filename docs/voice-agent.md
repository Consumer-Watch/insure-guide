# Code-managed Vapi agent

Vapi owns the entire voice layer: the provided phone number, transcription,
model execution, speech, interruption handling, and call orchestration. Hono
exposes `POST /webhook/vapi` for Vapi events and one authenticated REST
endpoint for each application tool.

## Source of truth

- `src/lib/tools/index.ts` is the only tool registry.
- `src/lib/vapi/agent-config.ts` contains the prompt and shared assistant settings.
- `src/lib/vapi/gitops-resources.ts` generates Vapi function definitions directly from each tool's Zod schema.
- `vapi/resources/insure-guide/` contains the single assistant and four tool resources consumed by the vendored official Vapi GitOps engine.
- `vapi/runtime-bindings.json` maps the one code resource to its deployed assistant UUID.

The only exposed tools are:

- `ragLookup`
- `fillField`
- `getFormFields`
- `searchForm`

Form IDs, field keys, labels, types, validation, and options come from Supabase. The agent must call `searchForm`, then `getFormFields`, before `fillField`; it has no default or hardcoded form.

`searchForm` accepts `form_name` and an optional two-letter `state` code. It returns only the highest-ranked selected form. `getFormFields` receives that form ID and returns its field definitions.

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

Set `VAPI_SERVER_CREDENTIAL_ID` to that credential's UUID. Set the public HTTPS
origin serving Hono in `VAPI_PUBLIC_BASE_URL`; the generated resources append
the appropriate event or tool route automatically.

For local development with the configured Hookdeck source, start Hono and the
tunnel in separate terminals:

```bash
bun run dev
bun run tunnel
```

The Hookdeck listener must stay rooted at `/` so it forwards the incoming
request path. Do not set a fixed `--path`, or every tool request will be sent to
the same local handler.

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

## 3. Bind one existing assistant

Set the ID of the one assistant this repository will manage:

```env
VAPI_ASSISTANT_ID=00000000-0000-0000-0000-000000000000
```

Then pull only that assistant:

```bash
bun run vapi:pull
```

The wrapper always sends the official GitOps engine `--type assistants --id
VAPI_ASSISTANT_ID`. It does not materialize the organization's other
assistants, phone numbers, or resources. It follows `model.toolIds` and
bootstraps only the saved tools attached to that assistant.

The wrapper always uses GitOps bootstrap mode and disables binding discovery.
It refreshes the UUID and drift baseline for that one assistant without
materializing dashboard resources into `vapi/resources/`. An unscoped
organization pull is not exposed by the repository's package scripts.

The pull also writes an ignored inspection snapshot to
`vapi/remote/insure-guide.json` and its extracted prompt to
`vapi/remote/insure-guide-system-prompt.md`. These show remote Vapi state and
are never applied as managed resources.

Inspect the exact local code definition or compare it with the selected remote
assistant:

```bash
bun run vapi:show
bun run vapi:show:prompt
bun run vapi:show:tools
bun run vapi:show:remote
bun run vapi:show:remote:prompt
bun run vapi:show:remote:tools
```

Do not commit `.env` or GitOps drift snapshots. Commit the generated
`.vapi-state.insure-guide.json`: it contains resource UUID mappings rather than
credentials and lets CI update the same assistant instead of creating another
one.

## 4. Preview and apply

```bash
bun run vapi:plan
bun run vapi:apply
bun run vapi:bindings
```

The first creation of new resource files may trigger the official GitOps orphan-safety gate. Review every proposed creation and pass the upstream approval flag only for the reviewed first apply; the wrapper intentionally never bypasses this gate automatically.

There is no second development or production assistant. Test the preview and
the one managed assistant carefully before applying. In GitHub, configure
`vapi-readonly` and `vapi-production` environments.
Protect `vapi-readonly` before allowing a pull request to use the Vapi API key,
and require reviewers for `vapi-production`. Store `VAPI_API_KEY` as an
environment secret and the non-secret public URL, slug, assistant ID, and
credential ID as environment variables.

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

The smoke command verifies that the deployed assistant contains exactly the registry's four tool names and checks Hono health when a public base URL is configured.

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

- `assistant-request`: selects the single code-managed assistant and supplies bounded caller history.
- `tool-calls`: validates the event and Zod arguments, constructs trusted caller context from the Vapi call, executes the registry entry, and returns Vapi's correlated `results`.
- `end-of-call-report`: upserts Vapi's call summary and metadata by call ID.

Vapi's API Request tools call:

- `POST /api/tools/rag-lookup`
- `POST /api/tools/search-form`
- `POST /api/tools/get-form-fields`
- `POST /api/tools/fill-field`

All event and tool requests require the Custom Credential bearer token. Caller
identity and call ID are injected as static Vapi body fields and are never
accepted from model-generated tool arguments.

## Drift, audit, and rollback

```bash
bun run vapi:plan
bun run vapi:rollback -- --list
bun run vapi:rollback -- --to <ISO-timestamp>
```

CI validates TypeScript, the exact tool list, generated schemas, and the one
assistant resource. With Vapi secrets configured, it performs a read-only plan
for the resources managed by this repository. It does not run the upstream
organization-wide audit. Rollback uses the official GitOps snapshot flow; for
a source rollback, revert the Git commit, preview, and reapply it.

For the day-to-day prompt and tool workflow, see
[Updating Vapi from code](./updating-vapi.md).
