# Updating Vapi from code

This repository is the source of truth for one InsureGuide Vapi assistant.
Do not make routine prompt, tool, model, voice, or webhook changes in the Vapi
dashboard. Dashboard changes create drift and can be overwritten by the next
GitOps apply.

## Where changes belong

| Change | Source file |
|---|---|
| System prompt and spoken behavior | `src/lib/vapi/agent-config.ts` |
| First message, model, voice, transcriber, timeout, interruption, artifacts | `src/lib/vapi/agent-config.ts` |
| Tool names and registry membership | `src/lib/tools/index.ts` |
| `ragLookup` schema and behavior | `src/lib/tools/question-answering.ts` |
| `searchForm` schema and behavior | `src/lib/tools/form-search.ts` |
| `fillField` schema and behavior | `src/lib/tools/form-fill.ts` |
| Vapi JSON Schema generation | `src/lib/vapi/gitops-resources.ts` |
| Single assistant resource | `vapi/resources/insure-guide/assistants/insure-guide.ts` |
| Vapi tool resources | `vapi/resources/insure-guide/tools/` |

The tool resource files are intentionally thin. They call
`createVapiToolResource`, which converts the core tool's Zod schema and
description into Vapi's function definition. Do not manually duplicate a JSON
Schema in the Vapi resource or dashboard.

## Viewing the assistant

View the exact local configuration that a GitOps apply will send:

```bash
# Complete assistant definition, final composed system prompt, and tools
bun run vapi:show

# Just the final system prompt messages
bun run vapi:show:prompt

# Just the generated tool definitions and JSON Schemas
bun run vapi:show:tools
```

The system prompt is composed in `src/lib/vapi/agent-config.ts` from the base
prompt in `src/lib/agents/system-prompt.ts`. `vapi:show:prompt` displays the
final combined value Vapi receives.

To compare code with the currently deployed assistant, including the saved
tools referenced by its remote `model.toolIds`, run:

```bash
bun run vapi:show:remote
bun run vapi:show:remote:prompt
bun run vapi:show:remote:tools
```

The remote command uses only `VAPI_ASSISTANT_ID` and fetches only that
assistant and the tools directly attached to it.

## Before editing

Install dependencies and pull current remote state:

```bash
bun install
npm ci --prefix vapi --omit=optional
bun run vapi:pull
```

`vapi:pull` requires `VAPI_ASSISTANT_ID` and refreshes only that assistant's
GitOps UUID and drift baseline. It always runs in state-only bootstrap mode,
disables phone binding discovery, and does not materialize dashboard resources
into `vapi/resources/`. It follows only that assistant's `model.toolIds`,
bootstraps those tool mappings, and then discards unrelated credential and
resource mappings. Commit the generated
`vapi/.vapi-state.insure-guide.json` so local development and CI continue to
update that same assistant.

For inspection, the same pull saves two ignored, read-only files:

- `vapi/remote/insure-guide.json` contains the complete remote assistant
  definition and the full definitions of its attached saved tools.
- `vapi/remote/insure-guide-system-prompt.md` contains the remote system prompt
  by itself.

These files show dashboard state; they are not applied by GitOps and are not
the code source of truth.

## Updating the prompt or assistant settings

1. Edit `VAPI_SYSTEM_PROMPT` or the returned assistant configuration in
   `src/lib/vapi/agent-config.ts`.
2. Keep all assistant behavior in that one configuration. This repository does
   not create environment-specific assistant copies.
3. Validate and preview:

```bash
bun run typecheck
bun run test
bun run vapi:validate
bun run vapi:plan
```

4. Apply the reviewed change and test a real call:

```bash
bun run vapi:apply
bun run vapi:bindings
bun run vapi:smoke
```

The protected `vapi-production` GitHub environment is the recommended way to
apply the single live assistant after reviewing the plan.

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
4. Run the validation and apply commands above.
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

The current contract intentionally exposes exactly `ragLookup`, `fillField`,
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
7. Add the resource path to the managed selection in
   `scripts/vapi/run-gitops.ts`.
8. Update the exact-name tests and the system prompt.
9. Validate, preview, and review the new-resource safety warning.

The official GitOps engine blocks unclassified new files. Only after confirming
that every listed orphan is a genuinely new Vapi resource should you run:

```bash
bun run vapi:apply -- --allow-new-files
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
- A real phone call completes the changed flow.

## Drift and rollback

Detect dashboard drift:

```bash
bun run vapi:plan
```

`vapi:plan` previews the assistant and tool resources explicitly managed by
this repository. The upstream organization-wide audit is intentionally not
part of the normal workflow because unrelated Vapi resources are out of scope.

List and restore GitOps snapshots:

```bash
bun run vapi:rollback -- --list
bun run vapi:rollback -- --to <ISO-timestamp>
```

For a normal source rollback, revert the Git commit, run `vapi:plan`, apply the
previous configuration, test it, and reapply it.
