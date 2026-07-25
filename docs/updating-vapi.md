# Updating Vapi from code

This repository is the source of truth for the InsureGuide Vapi assistants.
Do not make routine prompt, tool, model, voice, or webhook changes in the Vapi
dashboard. Dashboard changes create drift and can be overwritten by the next
GitOps apply.

## Where changes belong

| Change | Source file |
|---|---|
| System prompt and spoken behavior | `src/lib/vapi/agent-config.ts` |
| First message, model, voice, transcriber, timeout, interruption, artifacts | `src/lib/vapi/agent-config.ts` |
| Tool names and registry membership | `src/lib/tools/index.ts` |
| `rag_lookup` schema and behavior | `src/lib/tools/question-answering.ts` |
| `searchForm` schema and behavior | `src/lib/tools/form-search.ts` |
| `fillField` schema and behavior | `src/lib/tools/form-fill.ts` |
| Vapi JSON Schema generation | `src/lib/vapi/gitops-resources.ts` |
| Development/production assistant resources | `vapi/resources/insure-guide/assistants/` |
| Vapi tool resources | `vapi/resources/insure-guide/tools/` |

The tool resource files are intentionally thin. They call
`createVapiToolResource`, which converts the core tool's Zod schema and
description into Vapi's function definition. Do not manually duplicate a JSON
Schema in the Vapi resource or dashboard.

## Before editing

Install dependencies and pull current remote state:

```bash
bun install
npm ci --prefix vapi --omit=optional
bun run vapi:pull
```

Review any dashboard drift before continuing. A pull is local-first and will
not silently overwrite a locally modified resource.

## Updating the prompt or assistant settings

1. Edit `VAPI_SYSTEM_PROMPT` or the returned assistant configuration in
   `src/lib/vapi/agent-config.ts`.
2. Keep shared behavior in the common configuration so development and
   production stay aligned.
3. If a setting must differ by stage, branch on the existing `stage` argument
   rather than creating an unrelated assistant definition.
4. Validate and preview:

```bash
bun run typecheck
bun run test
bun run vapi:validate
bun run vapi:plan
```

5. Apply to development and test a real call:

```bash
bun run vapi:apply:dev
bun run vapi:bindings
bun run vapi:smoke
```

6. After reviewing the Git diff and development call, apply production:

```bash
bun run vapi:apply:prod
bun run vapi:bindings
VAPI_STAGE=prod bun run vapi:smoke
```

Production should normally be applied through the protected `vapi-prod`
GitHub environment.

## Updating an existing tool

Each tool has one core definition containing `description`, `inputSchema`, and
`execute`. Change that definition directly; the Vapi schema is generated from
it.

For a schema or behavior change:

1. Update the relevant file in `src/lib/tools/`.
2. Keep caller identity out of model arguments. Identity must continue to come
   from `ToolRuntimeContext` built by the authenticated Vapi webhook.
3. Add or update tests in `tests/vapi-tools.test.ts` and
   `tests/vapi-webhook.test.ts`.
4. Run the validation and development apply commands above.
5. Deploy the updated Hono application whenever `execute` or webhook behavior
   changed.

Coordinate schema and backend deployments carefully:

- For a new optional argument, deploy Hono support first, then apply the Vapi
  schema.
- For a renamed or removed argument, make Hono temporarily accept both shapes,
  apply the Vapi schema, verify active calls, and remove compatibility in a
  later deployment.
- For description-only changes, only the Vapi resource needs applying.

This ordering prevents Vapi from sending arguments that the deployed Hono
version cannot yet process.

## Adding or removing a tool

The current contract intentionally exposes exactly `rag_lookup`, `fillField`,
and `searchForm`. Changing that list is an API change.

To add a tool deliberately:

1. Implement an `AgentTool` in `src/lib/tools/`.
2. Add it to `agentTools` in `src/lib/tools/index.ts`.
3. Add a stable resource ID in `VAPI_RESOURCE_IDS.tools`.
4. Add the resource ID to the assistant's `model.toolIds`.
5. Add its request messages to the `toolMessages` map in
   `src/lib/vapi/gitops-resources.ts`.
6. Add a thin resource file under
   `vapi/resources/insure-guide/tools/`.
7. Add the resource path to the stage selection in
   `scripts/vapi/run-gitops.ts`.
8. Update the exact-name tests and the system prompt.
9. Validate, preview, and review the new-resource safety warning.

The official GitOps engine blocks unclassified new files. Only after confirming
that every listed orphan is a genuinely new Vapi resource should you run:

```bash
bun run vapi:apply:dev -- --allow-new-files
```

Never add `--allow-new-files` to the default scripts or CI workflow.

To remove a tool, first remove it from the assistant prompt and `toolIds`, apply
and verify that no calls request it, then remove its registry entry and resource
file in a later change. Do not delete remote resources with an unreviewed
force operation.

## Review checklist

Before production apply, confirm:

- `agentTools` contains the intended names only.
- Generated schemas match the Zod inputs.
- No `user_id` or `phone_number` appears in model-controlled arguments.
- Prompt instructions match the tool schemas and result shapes.
- Hono is deployed before any incompatible Vapi schema starts using it.
- `bun run vapi:plan` shows only expected resources.
- A development phone call completes the changed flow.

## Drift and rollback

Detect dashboard drift:

```bash
bun run vapi:audit
bun run vapi:plan
```

List and restore GitOps snapshots:

```bash
bun run vapi:rollback -- --list
bun run vapi:rollback -- --to <ISO-timestamp>
```

For a normal source rollback, revert the Git commit, run `vapi:plan`, apply the
previous development configuration, test it, and then apply production.
