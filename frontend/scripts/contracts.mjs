import {readFile, mkdir, writeFile} from "node:fs/promises";
import Ajv2020 from "ajv/dist/2020.js";
import standalone from "ajv/dist/standalone/index.js";
import {compile} from "json-schema-to-typescript";

const {components} = JSON.parse(await readFile("contracts/operations.openapi.json", "utf8"));
const ajv = new Ajv2020({code:{source:true, esm:true}});
const names = {};
const types = [];
const guards = [];
for (const [name, schema] of Object.entries(components.schemas)) {
  ajv.addSchema(schema, name);
  names["is" + name] = name;
  types.push(await compile(schema, name, {bannerComment:"", additionalProperties:true}));
  guards.push("export function is" + name + "(input: unknown): input is " + name + ";");
}
const dir = "src/generated/";
await mkdir(dir, {recursive:true});
await writeFile(dir + "types.ts", types.join("\n"));
await writeFile(dir + "validate.js", standalone.default(ajv, names));
await writeFile(dir + "validate.d.ts",
  "import type {" + Object.keys(components.schemas).join(",") + "} from './types';\n" + guards.join("\n") + "\n");
