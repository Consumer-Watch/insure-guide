import { AGENT_SYSTEM_PROMPT } from "../agents/system-prompt";

export const VAPI_RESOURCE_IDS = {
  assistant: "insure-guide",
  tools: {
    ragLookup: "rag-lookup",
    fillField: "fill-field",
    getFormFields: "get-form-fields",
    searchForm: "search-form",
  },
} as const;

export const VAPI_SYSTEM_PROMPT = AGENT_SYSTEM_PROMPT;

function normalizePublicBaseUrl(value: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${label} must be a valid absolute URL`);
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`${label} must use https`);
  }

  return parsed.toString().replace(/\/$/, "");
}

function publicBaseUrl(): string {
  const value = process.env.VAPI_PUBLIC_BASE_URL?.trim();
  if (!value) {
    throw new Error("VAPI_PUBLIC_BASE_URL is required to load Vapi resources");
  }
  return normalizePublicBaseUrl(value, "VAPI_PUBLIC_BASE_URL");
}

function webhookCredentialId(): string {
  const value = process.env.VAPI_SERVER_CREDENTIAL_ID?.trim();
  if (!value) {
    throw new Error(
      "VAPI_SERVER_CREDENTIAL_ID is required to load authenticated Vapi resources. " +
        "Create a Vapi Bearer Token Custom Credential with VAPI_WEBHOOK_TOKEN, then set its ID."
    );
  }
  return value;
}

export function createVapiWebhookServer() {
  return {
    url: `${publicBaseUrl()}/webhook/vapi`,
    timeoutSeconds: 20,
    credentialId: webhookCredentialId(),
    backoffPlan: {
      type: "exponential",
      maxRetries: 3,
      baseDelaySeconds: 1,
      excludedStatusCodes: [400, 401, 403, 404, 413, 422],
    },
  };
}

const VAPI_TOOL_API_PATHS = {
  ragLookup: "/api/tools/rag-lookup",
  searchForm: "/api/tools/search-form",
  getFormFields: "/api/tools/get-form-fields",
  fillField: "/api/tools/fill-field",
} as const;

export type VapiApiToolName = keyof typeof VAPI_TOOL_API_PATHS;

export function createVapiApiRequestTarget(name: VapiApiToolName) {
  return {
    url: `${publicBaseUrl()}${VAPI_TOOL_API_PATHS[name]}`,
    credentialId: webhookCredentialId(),
  };
}

export function createVapiAssistantResource() {
  return {
    name: "Healthcare Insurance Agent",
    firstMessage:
      "Hello! I'm Clara, from InsureGuide. I'm here to help you understand your options with health insurance, answer your questions, and even assist with applying for Medicaid. How can I help you today?",
    voicemailMessage: "Please call back when you're available.",
    endCallMessage: "Goodbye.",
    model: {
      provider: "google",
      model: "gemini-2.5-flash",
      messages: [{ role: "system", content: VAPI_SYSTEM_PROMPT }],
      toolIds: [
        VAPI_RESOURCE_IDS.tools.ragLookup,
        VAPI_RESOURCE_IDS.tools.fillField,
        VAPI_RESOURCE_IDS.tools.getFormFields,
        VAPI_RESOURCE_IDS.tools.searchForm,
      ],
    },
    voice: {
      provider: "11labs",
      model: "eleven_turbo_v2_5",
      voiceId: "DLsHlh26Ugcm6ELvS0qi",
      stability: 0.5,
      similarityBoost: 0.75,
      fallbackPlan: {
        voices: [
          {
            provider: "11labs",
            model: "eleven_multilingual_v2",
            voiceId: "sarah",
            stability: 0.5,
            similarityBoost: 0.75,
          },
        ],
      },
    },
    transcriber: {
      provider: "deepgram",
      model: "nova-2",
      language: "multi",
      numerals: false,
      confidenceThreshold: 0.4,
      fallbackPlan: {
        transcribers: [
          {
            provider: "openai",
            model: "gpt-4o-transcribe",
            language: "en",
          },
        ],
      },
    },
    serverMessages: [],
    analysisPlan: {
      summaryPlan: {
        enabled: false,
      },
      successEvaluationPlan: {
        enabled: false,
      },
    },
    silenceTimeoutSeconds: 60,
    maxDurationSeconds: 996,
    backgroundDenoisingEnabled: true,
  };
}
