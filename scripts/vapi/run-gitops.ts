import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { VAPI_RESOURCE_IDS } from "../../src/lib/vapi/agent-config";

const [requestedCommand, ...rawForwardedArgs] = Bun.argv.slice(2);
const forwardedArgs = rawForwardedArgs.filter((argument) => argument !== "--");
const org = process.env.VAPI_ORG_SLUG ?? "insure-guide";
const engineDirectory = resolve("vapi");

if (!requestedCommand) {
  throw new Error("A Vapi GitOps command is required");
}

const managedResources = [
  `resources/${org}/tools/rag-lookup.ts`,
  `resources/${org}/tools/fill-field.ts`,
  `resources/${org}/tools/get-form-fields.ts`,
  `resources/${org}/tools/search-form.ts`,
  `resources/${org}/assistants/insure-guide.ts`,
];
const statePath = resolve(engineDirectory, `.vapi-state.${org}.json`);
const remoteSnapshotDirectory = resolve(engineDirectory, "remote");

type ResourceState = { uuid: string };

type GitOpsState = {
  credentials?: Record<string, ResourceState>;
  assistants?: Record<string, ResourceState>;
  structuredOutputs?: Record<string, ResourceState>;
  tools?: Record<string, ResourceState>;
  squads?: Record<string, ResourceState>;
  personalities?: Record<string, ResourceState>;
  scenarios?: Record<string, ResourceState>;
  simulations?: Record<string, ResourceState>;
  simulationSuites?: Record<string, ResourceState>;
  evals?: Record<string, ResourceState>;
};

async function normalizeManagedState(
  assistantId: string,
  attachedToolIds: ReadonlyMap<string, string>
): Promise<void> {
  const state = JSON.parse(await readFile(statePath, "utf8")) as GitOpsState;
  const assistantEntry = Object.values(state.assistants ?? {}).find(
    (entry) => entry.uuid === assistantId
  );

  if (!assistantEntry) {
    throw new Error(
      `Vapi pull completed but assistant ${assistantId} was not present in GitOps state`
    );
  }

  const tools = Object.fromEntries(
    Object.entries(VAPI_RESOURCE_IDS.tools).flatMap(
      ([toolName, resourceId]) => {
        const uuid =
          attachedToolIds.get(toolName) ?? state.tools?.[resourceId]?.uuid;
        return uuid ? [[resourceId, { uuid }]] : [];
      }
    )
  );

  const normalized: GitOpsState = {
    credentials: {},
    assistants: {
      [VAPI_RESOURCE_IDS.assistant]: assistantEntry,
    },
    structuredOutputs: {},
    tools,
    squads: {},
    personalities: {},
    scenarios: {},
    simulations: {},
    simulationSuites: {},
    evals: {},
  };

  const temporaryPath = `${statePath}.single-assistant.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(normalized, null, 2)}\n`);
  await rename(temporaryPath, statePath);
}

async function vapiGet(
  path: string,
  token: string
): Promise<Record<string, unknown>> {
  const baseUrl = process.env.VAPI_BASE_URL ?? "https://api.vapi.ai";
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(`Vapi API ${response.status}: ${await response.text()}`);
  }
  return response.json() as Promise<Record<string, unknown>>;
}

async function writeRemoteSnapshot(
  assistantId: string,
  assistant: Record<string, unknown>,
  attachedTools: Record<string, unknown>[]
): Promise<void> {
  await mkdir(remoteSnapshotDirectory, { recursive: true });

  const snapshotPath = resolve(
    remoteSnapshotDirectory,
    `${VAPI_RESOURCE_IDS.assistant}.json`
  );
  const snapshotTemporaryPath = `${snapshotPath}.tmp`;
  await writeFile(
    snapshotTemporaryPath,
    `${JSON.stringify(
      {
        source: "remote-vapi",
        assistantId,
        assistant,
        attachedTools,
      },
      null,
      2
    )}\n`
  );
  await rename(snapshotTemporaryPath, snapshotPath);

  const prompt = z
    .object({
      messages: z
        .array(
          z.object({
            role: z.string(),
            content: z.string().optional(),
          })
        )
        .default([]),
    })
    .passthrough()
    .parse(assistant.model).messages.find(
      (message) => message.role === "system"
    )?.content;

  const promptPath = resolve(
    remoteSnapshotDirectory,
    `${VAPI_RESOURCE_IDS.assistant}-system-prompt.md`
  );
  const promptTemporaryPath = `${promptPath}.tmp`;
  await writeFile(
    promptTemporaryPath,
    `${prompt ?? "<No remote system prompt configured>"}\n`
  );
  await rename(promptTemporaryPath, promptPath);
}

async function runGitOps(
  command: string,
  commandArgs: string[],
  token: string
): Promise<number> {
  const child = Bun.spawn(
    ["npm", "run", command, "--", org, ...commandArgs],
    {
      cwd: engineDirectory,
      env: {
        ...process.env,
        VAPI_TOKEN: token,
      },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    }
  );
  return child.exited;
}

let command = requestedCommand;
let commandArgs = [...forwardedArgs];
let pullAssistantId: string | undefined;

if (requestedCommand === "pull") {
  if (forwardedArgs.length > 0) {
    throw new Error(
      "vapi:pull does not accept extra arguments. Set VAPI_ASSISTANT_ID; the wrapper enforces one-assistant, state-only scope."
    );
  }
  const assistantId = process.env.VAPI_ASSISTANT_ID?.trim();
  if (!assistantId) {
    throw new Error(
      "VAPI_ASSISTANT_ID is required. vapi:pull is intentionally scoped to one assistant."
    );
  }
  pullAssistantId = z.string().uuid().parse(assistantId);
  commandArgs = [
    "--type",
    "assistants",
    "--id",
    pullAssistantId,
    "--bootstrap",
    "--skip-bindings",
  ];
} else if (requestedCommand === "plan") {
  command = "push";
  commandArgs = [
    ...managedResources,
    "--dry-run",
    "--strict",
    "--skip-bindings",
    ...forwardedArgs,
  ];
} else if (requestedCommand === "apply") {
  command = "apply";
  commandArgs = [
    ...managedResources,
    "--strict",
    "--skip-bindings",
    ...forwardedArgs,
  ];
}

const token =
  process.env.VAPI_API_KEY ??
  process.env.VAPI_TOKEN ??
  (command === "validate" ? "unused-local-validation-token" : undefined);

if (!token) {
  throw new Error(
    "VAPI_API_KEY is required for Vapi commands that access the remote organization"
  );
}

if (requestedCommand === "pull" && pullAssistantId) {
  const assistant = await vapiGet(`/assistant/${pullAssistantId}`, token);
  const toolIds = z
    .object({
      toolIds: z.array(z.string().uuid()).default([]),
    })
    .passthrough()
    .parse(assistant.model).toolIds;
  const attachedTools = new Map<string, string>();
  const attachedToolDefinitions: Record<string, unknown>[] = [];

  for (const toolId of toolIds) {
    const tool = await vapiGet(`/tool/${toolId}`, token);
    attachedToolDefinitions.push(tool);
    const name = z
      .object({
        function: z.object({ name: z.string() }).passthrough(),
      })
      .passthrough()
      .parse(tool).function.name;
    attachedTools.set(name, toolId);
  }

  await writeRemoteSnapshot(
    pullAssistantId,
    assistant,
    attachedToolDefinitions
  );

  let exitCode = await runGitOps(command, commandArgs, token);
  if (exitCode !== 0) process.exit(exitCode);

  if (toolIds.length > 0) {
    exitCode = await runGitOps(
      "pull",
      [
        "--type",
        "tools",
        ...toolIds.flatMap((id) => ["--id", id]),
        "--bootstrap",
        "--skip-bindings",
      ],
      token
    );
    if (exitCode !== 0) process.exit(exitCode);
  }

  await normalizeManagedState(pullAssistantId, attachedTools);
  const attachedNames = [...attachedTools.keys()];
  const expectedNames = Object.keys(VAPI_RESOURCE_IDS.tools);
  console.log(
    `Scoped GitOps state to assistant ${VAPI_RESOURCE_IDS.assistant}. Attached tools: ${attachedNames.join(", ") || "(none)"}.`
  );
  console.log(
    `Remote definitions saved to vapi/remote/${VAPI_RESOURCE_IDS.assistant}.json and vapi/remote/${VAPI_RESOURCE_IDS.assistant}-system-prompt.md.`
  );
  const unexpected = attachedNames.filter(
    (name) => !expectedNames.includes(name)
  );
  const missing = expectedNames.filter((name) => !attachedTools.has(name));
  if (unexpected.length > 0 || missing.length > 0) {
    console.warn(
      `Tool drift detected. Missing: ${missing.join(", ") || "(none)"}; unexpected: ${unexpected.join(", ") || "(none)"}. Run bun run vapi:show:remote, then bun run vapi:plan.`
    );
  }
  process.exit(0);
}

const exitCode = await runGitOps(command, commandArgs, token);

if (
  exitCode === 0 &&
  (requestedCommand === "plan" || requestedCommand === "apply")
) {
  const assistantId = z
    .string()
    .uuid()
    .parse(process.env.VAPI_ASSISTANT_ID);
  const assistant = await vapiGet(`/assistant/${assistantId}`, token);
  const toolIds = z
    .object({ toolIds: z.array(z.string().uuid()).default([]) })
    .passthrough()
    .parse(assistant.model).toolIds;
  const attachedTools = new Map<string, string>();
  const attachedToolDefinitions: Record<string, unknown>[] = [];

  for (const toolId of toolIds) {
    const tool = await vapiGet(`/tool/${toolId}`, token);
    attachedToolDefinitions.push(tool);
    const name = z
      .object({
        function: z.object({ name: z.string() }).passthrough(),
      })
      .passthrough()
      .parse(tool).function.name;
    attachedTools.set(name, toolId);
  }

  await normalizeManagedState(assistantId, attachedTools);
  await writeRemoteSnapshot(
    assistantId,
    assistant,
    attachedToolDefinitions
  );
}

process.exit(exitCode);
