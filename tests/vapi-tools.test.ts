import { describe, expect, test } from "bun:test";
import { agentTools, AGENT_TOOL_NAMES } from "../src/lib/tools";
import {
  createVapiAssistantResource,
  VAPI_RESOURCE_IDS,
  VAPI_SYSTEM_PROMPT,
} from "../src/lib/vapi/agent-config";
import { createVapiToolResource } from "../src/lib/vapi/gitops-resources";
import { formatFormSearchResult } from "../src/lib/tools/form-search";

describe("Vapi tool registry", () => {
  test("exports exactly the three approved tools", () => {
    expect([...AGENT_TOOL_NAMES].sort()).toEqual([
      "fillField",
      "rag_lookup",
      "searchForm",
    ]);
    expect(Object.keys(agentTools).sort()).toEqual([
      "fillField",
      "rag_lookup",
      "searchForm",
    ]);
  });

  test("generates Vapi definitions directly from the registry", () => {
    for (const name of AGENT_TOOL_NAMES) {
      const resource = createVapiToolResource(name);
      expect(resource.function.name).toBe(name);
      expect(resource.function.description).toBe(agentTools[name].description);
      expect(resource.function.parameters).toBeObject();
    }
  });

  test("keeps caller identity out of fillField arguments", () => {
    const schema = createVapiToolResource("fillField").function
      .parameters as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
      "field_id",
      "form_id",
      "value",
    ]);
    expect(schema.properties).not.toHaveProperty("user_id");
    expect(schema.properties).not.toHaveProperty("phone_number");
    expect(schema.required?.sort()).toEqual([
      "field_id",
      "form_id",
      "value",
    ]);
  });

  test("contains no form or field defaults in the Vapi prompt", () => {
    expect(VAPI_SYSTEM_PROMPT.toLocaleLowerCase()).not.toContain("dc-medicaid");
    expect(VAPI_SYSTEM_PROMPT.toLocaleLowerCase()).not.toContain(
      "dc medicaid schema"
    );
    expect(VAPI_SYSTEM_PROMPT).toContain("Never assume a default form");
  });

  test("maps stored field keys to Vapi field IDs without a hardcoded form", () => {
    const result = formatFormSearchResult({
      id: "11111111-1111-4111-8111-111111111111",
      form_name: "Example application",
      annotation_status: "ready",
      last_updated_at: "2026-07-24T00:00:00.000Z",
      form_fields: [
        {
          field_key: "applicant_name",
          label: "Applicant name",
          description: "The applicant's full name",
          required: true,
          field_type: "text",
          page: 1,
          bbox: { x: 10, y: 10, width: 100, height: 20 },
        },
      ],
    });

    expect(result.form_id).toBe("11111111-1111-4111-8111-111111111111");
    expect(result.fields).toEqual([
      {
        field_id: "applicant_name",
        label: "Applicant name",
        description: "The applicant's full name",
        required: true,
        type: "text",
        options: undefined,
      },
    ]);
  });

  test("attaches the three generated resources to each assistant", () => {
    process.env.VAPI_PUBLIC_BASE_URL = "https://voice.example.com";
    const assistant = createVapiAssistantResource("dev");
    expect(assistant.model.toolIds).toEqual([
      VAPI_RESOURCE_IDS.tools.rag_lookup,
      VAPI_RESOURCE_IDS.tools.fillField,
      VAPI_RESOURCE_IDS.tools.searchForm,
    ]);
    expect(assistant.serverMessages).toEqual([
      "tool-calls",
      "end-of-call-report",
    ]);
    expect(assistant.server.url).toBe(
      "https://voice.example.com/webhook/vapi"
    );
  });

  test("the active fill tool does not import the legacy form schema", async () => {
    const source = await Bun.file("src/lib/tools/form-fill.ts").text();
    expect(source).not.toContain("FORM_FIELD_MAP");
    expect(source).not.toContain("DC_MEDICAID_SCHEMA");
    expect(source).not.toContain("DEFAULT_FORM_ID");
    expect(source).not.toContain("../forms/service");
  });
});
