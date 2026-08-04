# Backend documentation

Documentation for the InsureGuide Hono backend.

## Forms and voice

| Document | Description |
|----------|-------------|
| [Form field extraction](./form-field-extraction.md) | PDF ingest, extraction, annotation, submissions, and rendering |
| [Vapi agent setup](./voice-agent.md) | Code-managed assistant, tools, webhooks, Vapi-provided number, deployment, drift, and rollback |
| [Updating Vapi from code](./updating-vapi.md) | Safely deploy prompt, tool, and assistant-setting changes without using the dashboard |

## Related code

| Path | Role |
|------|------|
| `src/lib/tools/` | Exact Vapi-neutral registry: `ragLookup`, `searchForm`, `getFormFields`, `fillField` |
| `src/lib/vapi/` | Prompt, assistant resources, schema generation, and runtime bindings |
| `src/lib/forms/` | PDF ingest, extraction, annotation, rendering, and generic submissions |
| `src/routes/vapi-webhook.ts` | Authenticated Vapi assistant, tool-call, and call-report events |
| `vapi/resources/` | Official Vapi GitOps resources for development and production |

See [`.env.example`](../.env.example) for runtime and GitOps configuration.
