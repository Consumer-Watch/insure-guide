import { resolve } from "node:path";

const [requestedCommand, ...rawForwardedArgs] = Bun.argv.slice(2);
const forwardedArgs = rawForwardedArgs.filter((argument) => argument !== "--");
const org = process.env.VAPI_ORG_SLUG ?? "insure-guide";
const engineDirectory = resolve("vapi");

if (!requestedCommand) {
  throw new Error("A Vapi GitOps command is required");
}

const stageResources = (stage: "dev" | "prod") => [
  `resources/${org}/tools/rag-lookup.ts`,
  `resources/${org}/tools/fill-field.ts`,
  `resources/${org}/tools/search-form.ts`,
  `resources/${org}/assistants/insure-guide-${stage}.ts`,
];

let command = requestedCommand;
let commandArgs = [...forwardedArgs];

if (requestedCommand === "plan") {
  command = "push";
  commandArgs = ["--dry-run", "--strict", ...forwardedArgs];
} else if (requestedCommand === "apply-dev") {
  command = "apply";
  commandArgs = [...stageResources("dev"), "--strict", ...forwardedArgs];
} else if (requestedCommand === "apply-prod") {
  command = "apply";
  commandArgs = [...stageResources("prod"), "--strict", ...forwardedArgs];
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

process.exit(await child.exited);
