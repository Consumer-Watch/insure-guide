import { z } from "zod";

const optionalValue = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional()
);

const envSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  GEMINI_API_KEY: optionalValue,
  GOOGLE_GENERATIVE_AI_API_KEY: optionalValue,
  ANTHROPIC_API_KEY: optionalValue,
  COHERE_API_KEY: optionalValue,
  VAPI_API_KEY: optionalValue,
  VAPI_ORG_SLUG: optionalValue,
  VAPI_DEV_ASSISTANT_ID: optionalValue,
  VAPI_PROD_ASSISTANT_ID: optionalValue,
  VAPI_PHONE_NUMBER_ID: optionalValue,
  VAPI_SERVER_CREDENTIAL_ID: optionalValue,
  VAPI_PUBLIC_BASE_URL: optionalValue,
  VAPI_BINDINGS_FILE: optionalValue,
  VAPI_STAGE: z.enum(["dev", "prod"]).default("dev"),
  VAPI_WEBHOOK_TOKEN: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(32).optional()
  ),
  LOG_LEVEL: z
    .enum(["error", "warn", "info", "http", "verbose", "debug", "silly"])
    .default("info"),
  PORT: z.coerce.number().int().positive().default(3001),
});

export type Env = z.infer<typeof envSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) return cachedEnv;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues
      .map((issue) => issue.path.join("."))
      .join(", ");
    throw new Error(`Missing or invalid environment variables: ${missing}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

export function getGeminiApiKey(): string | undefined {
  const env = getEnv();
  return env.GEMINI_API_KEY ?? env.GOOGLE_GENERATIVE_AI_API_KEY;
}

export function getAnthropicApiKey(): string | undefined {
  return getEnv().ANTHROPIC_API_KEY;
}
