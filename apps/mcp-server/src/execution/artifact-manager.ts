import path from "node:path";
import fs from "node:fs/promises";
import type { Sandbox } from "../runtime/sandbox.js";
import type { Artifact } from "@ai-self-test/evidence";

export async function saveArtifact(
  sb: Sandbox,
  name: string,
  data: Buffer | string,
  contentType?: string,
): Promise<Artifact> {
  const target = path.join(sb.spec.artifactsDir, name);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, data);
  const stat = await fs.stat(target);
  return { name, path: target, contentType, sizeBytes: stat.size };
}
