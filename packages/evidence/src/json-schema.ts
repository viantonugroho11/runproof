import { Ajv, type ErrorObject } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";

// ajv-formats is CommonJS: Node hands ESM importers the function, but its types describe a namespace.
const addFormats = addFormatsModule as unknown as typeof addFormatsModule.default;

function describe(e: ErrorObject): string {
  const detail =
    e.keyword === "additionalProperties"
      ? ` "${e.params.additionalProperty}"`
      : e.keyword === "enum"
        ? ` ${JSON.stringify(e.params.allowedValues)}`
        : "";
  return `${e.instancePath || "(root)"} ${e.message}${detail}`;
}

/**
 * Validate `value`; returns the problems, empty when it conforms. Throws when the schema itself is
 * invalid or uses a keyword or format that cannot be enforced: ignoring it would be a false pass.
 */
export function jsonSchemaErrors(schema: object, value: unknown): string[] {
  const uri = (schema as { $schema?: unknown }).$schema;
  const Validator = typeof uri === "string" && uri.includes("2020-12") ? Ajv2020 : Ajv;
  // A fresh instance per call: a shared one rejects a second schema with the same $id.
  const ajv = new Validator({
    allErrors: true,
    strictSchema: true,
    strictTypes: false,
    strictTuples: false,
    logger: false,
  });
  addFormats(ajv);
  // OpenAPI annotations: they carry no constraint.
  ajv.addVocabulary(["example", "externalDocs", "xml"]);
  const validate = ajv.compile(schema);
  return validate(value) ? [] : (validate.errors ?? []).map(describe);
}
