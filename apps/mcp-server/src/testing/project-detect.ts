import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const ProjectDetectInputSchema = z.object({
  workspace: z.string().describe("absolute path to the project workspace"),
});

export type ProjectDetectInput = z.infer<typeof ProjectDetectInputSchema>;

async function has(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readJson(p: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await fs.readFile(p, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function projectDetect(input: ProjectDetectInput) {
  const ws = path.resolve(input.workspace);
  const pkg = await readJson(path.join(ws, "package.json"));
  const goMod = await has(path.join(ws, "go.mod"));
  const pyProject = await has(path.join(ws, "pyproject.toml"));
  const requirements = await has(path.join(ws, "requirements.txt"));
  const pomXml = await has(path.join(ws, "pom.xml"));
  const gradle = (await has(path.join(ws, "build.gradle"))) || (await has(path.join(ws, "build.gradle.kts")));
  const dockerfile = await has(path.join(ws, "Dockerfile"));
  const compose =
    (await has(path.join(ws, "docker-compose.yml"))) ||
    (await has(path.join(ws, "docker-compose.yaml"))) ||
    (await has(path.join(ws, "compose.yml"))) ||
    (await has(path.join(ws, "compose.yaml")));
  const makefile = await has(path.join(ws, "Makefile"));
  const playwrightConfig =
    (await has(path.join(ws, "playwright.config.ts"))) || (await has(path.join(ws, "playwright.config.js")));
  const cypressConfig =
    (await has(path.join(ws, "cypress.config.ts"))) || (await has(path.join(ws, "cypress.config.js")));

  const deps: Record<string, string> = {
    ...(pkg?.dependencies as Record<string, string> | undefined),
    ...(pkg?.devDependencies as Record<string, string> | undefined),
  };
  const hasDep = (name: string) => Object.prototype.hasOwnProperty.call(deps, name);

  const isTypeScript = hasDep("typescript") || (await has(path.join(ws, "tsconfig.json")));

  return {
    workspace: ws,
    languages: {
      node: !!pkg,
      typescript: isTypeScript,
      go: goMod,
      python: pyProject || requirements,
      java: pomXml || gradle,
    },
    infra: {
      docker: dockerfile,
      dockerCompose: compose,
      makefile,
    },
    testing: {
      jest: hasDep("jest"),
      vitest: hasDep("vitest"),
      playwright: playwrightConfig || hasDep("@playwright/test"),
      cypress: cypressConfig || hasDep("cypress"),
      goTest: goMod,
      maven: pomXml,
      gradle,
    },
    packageScripts: (pkg?.scripts as Record<string, string> | undefined) ?? {},
  };
}
