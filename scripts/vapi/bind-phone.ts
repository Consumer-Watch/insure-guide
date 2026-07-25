import { z } from "zod";

const phoneSchema = z
  .object({
    id: z.string().uuid(),
    orgId: z.string().optional(),
    provider: z.string(),
    assistantId: z.string().nullable().optional(),
    server: z
      .object({
        url: z.string().optional(),
        credentialId: z.string().optional(),
        timeoutSeconds: z.number().optional(),
        backoffPlan: z.record(z.string(), z.unknown()).optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function publicWebhookUrl(): string {
  const value =
    process.env.VAPI_PROD_PUBLIC_BASE_URL?.trim() ||
    required("VAPI_PUBLIC_BASE_URL");
  const parsed = new URL(value);
  if (parsed.protocol !== "https:") {
    throw new Error("The production Vapi public base URL must use https");
  }
  return `${parsed.toString().replace(/\/$/, "")}/webhook/vapi`;
}

const apiKey = required("VAPI_API_KEY");
const phoneId = z.string().uuid().parse(required("VAPI_PHONE_NUMBER_ID"));
const credentialId = z
  .string()
  .uuid()
  .parse(required("VAPI_SERVER_CREDENTIAL_ID"));
const expectedOrgId = process.env.VAPI_ORG_ID?.trim();
const baseUrl = process.env.VAPI_BASE_URL ?? "https://api.vapi.ai";
const apply = Bun.argv.includes("--apply");

async function request(path: string, init?: RequestInit) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  if (!response.ok) {
    throw new Error(
      `Vapi API ${response.status}: ${(await response.text()).slice(0, 1_000)}`
    );
  }

  return response.json();
}

const current = phoneSchema.parse(await request(`/phone-number/${phoneId}`));
if (current.provider !== "vapi") {
  throw new Error(
    `Refusing to bind phone ${phoneId}: expected provider "vapi", received "${current.provider}"`
  );
}
if (expectedOrgId && current.orgId !== expectedOrgId) {
  throw new Error(
    `Refusing to bind phone ${phoneId}: organization ID does not match VAPI_ORG_ID`
  );
}

const desiredServer = {
  ...(current.server ?? {}),
  url: publicWebhookUrl(),
  credentialId,
  timeoutSeconds: 20,
  backoffPlan: {
    type: "exponential",
    maxRetries: 3,
    baseDelaySeconds: 1,
    excludedStatusCodes: [400, 401, 403, 404, 413, 422],
  },
};

const changed =
  current.assistantId != null ||
  current.server?.url !== desiredServer.url ||
  current.server?.credentialId !== desiredServer.credentialId;

console.log(
  JSON.stringify(
    {
      mode: apply ? "apply" : "dry-run",
      phoneId,
      provider: current.provider,
      changes: changed
        ? {
            assistantId: {
              from: current.assistantId ?? null,
              to: null,
            },
            serverUrl: {
              from: current.server?.url ?? null,
              to: desiredServer.url,
            },
            credentialId: {
              from: current.server?.credentialId ?? null,
              to: desiredServer.credentialId,
            },
          }
        : {},
    },
    null,
    2
  )
);

if (!changed) {
  console.log("Phone binding is already current.");
  process.exit(0);
}

if (!apply) {
  console.log("Dry run only. Re-run with --apply to update the Vapi number.");
  process.exit(0);
}

await request(`/phone-number/${phoneId}`, {
  method: "PATCH",
  body: JSON.stringify({
    assistantId: null,
    server: desiredServer,
  }),
});

console.log("Vapi phone binding updated.");
