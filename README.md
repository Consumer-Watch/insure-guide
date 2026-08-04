# InsureGuide

InsureGuide uses Vapi for the complete phone-call runtime and Hono for authenticated webhooks, caller context, retrieval, and database-backed form filling.

The single Vapi assistant is managed from this repository. Its prompt, model,
voice, transcriber, endpointing, artifacts, tools, webhook settings, phone
binding, validation, and drift checks are all code-managed.

## Architecture

```text
Vapi-provided phone number
  -> Vapi assistant (telephony, STT, model, TTS, turn handling)
  -> Hono
     - POST /webhook/vapi (Vapi events)
     - POST /api/tools/rag-lookup
     - POST /api/tools/search-form
     - POST /api/tools/fill-field
  -> Supabase
```

Vapi is the sole voice runtime; Hono handles authenticated events and exposes
each application tool through its own REST endpoint.

## Start

```bash
cp .env.example .env
bun install
npm ci --prefix vapi --omit=optional
bun run dev
```

For a production process, set `NODE_ENV=production` and run `bun run start`.
The Vapi control-plane API key is used by local and CI GitOps commands; webhook
requests are authenticated separately with `VAPI_WEBHOOK_TOKEN`.

## Validate

```bash
bun install
npm ci --prefix vapi --omit=optional
bun run typecheck
bun run test
bun run vapi:validate
```

See [Vapi agent setup](./docs/voice-agent.md) for initial configuration and
[updating Vapi from code](./docs/updating-vapi.md) for the normal prompt/tool
deployment workflow. See [backend documentation](./docs/README.md) for the
forms pipeline.
