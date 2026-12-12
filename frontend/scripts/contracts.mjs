import {readFile, mkdir, readdir, unlink, writeFile} from "node:fs/promises";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import standalone from "ajv/dist/standalone/index.js";
import {compile} from "json-schema-to-typescript";

const openapi = JSON.parse(await readFile("contracts/operations.openapi.json", "utf8"));
// Compile standalone schemas with their local OpenAPI component references resolved.
const components = JSON.parse(JSON.stringify(openapi.components, (_key, value) =>
  value?.$ref?.startsWith("#/components/schemas/") ? openapi.components.schemas[value.$ref.split("/").pop()] : value));
const selection = JSON.parse(await readFile("../docs/api/selection-review-v1.schema.json", "utf8"));
const walletLookup = JSON.parse(await readFile("contracts/wallet-lookup-v1.schema.json", "utf8"));
const walletPositions = JSON.parse(await readFile("contracts/wallet-position-page-v1.schema.json", "utf8"));
const marketRules = JSON.parse(await readFile("contracts/market-rules-v1.schema.json", "utf8"));
const directory = JSON.parse(await readFile("contracts/run-directory-v1.schema.json", "utf8"));
const savedDraft = JSON.parse(await readFile("contracts/strategy-draft-v1.schema.json", "utf8"));
const jointForward = JSON.parse(await readFile("contracts/joint-forward-v1.schema.json", "utf8"));
const jointPeriod = JSON.parse(await readFile("contracts/joint-period-v1.schema.json", "utf8"));
const recordedSource = JSON.parse(await readFile("contracts/recorded-source.schema.json", "utf8"));
const shared = {
  "wallet-position-page-v1.schema.json#/properties/items/items/properties/market_identity": walletPositions.properties.items.items.properties.market_identity,
  "recorded-source.schema.json#/properties/windows/items": recordedSource.properties.windows.items,
};
for (const file of ["observation-coverage-v1.schema.json", "entry-capacity-v1.schema.json", "entry-quote-v1.schema.json"]) {
  shared[file] = JSON.parse(await readFile("contracts/" + file, "utf8"));
}
const resolveShared = (_key, value) => shared[value?.$ref] ?? value;
const research = JSON.parse(await readFile("contracts/research.openapi.json", "utf8"), resolveShared);
const schemas = {...components.schemas, ...research.components.schemas, JointPeriodReport: jointPeriod, JointForwardReport: jointForward, SavedDraft: savedDraft, RunDirectoryPage: directory, SelectionReview: selection, WalletLookup: walletLookup, WalletPositionPage: walletPositions, MarketRules: marketRules};
for (const [type, name] of Object.entries({
  IndependentRun: "independent-run", IndependentPeriod: "independent-period",
  JointReplayReport: "joint-replay",
})) {
  schemas[type] = JSON.parse(await readFile("contracts/" + name + ".schema.json", "utf8"), resolveShared);
}
schemas.RecordedSource = recordedSource;
const ajv = new Ajv2020({code:{source:true}});
addFormats(ajv, ["date-time", "uuid"]);
const names = {};
const types = [];
for (const [name, schema] of Object.entries(schemas)) {
  ajv.addSchema(schema, name);
  names[name] = name;
  types.push(await compile({...schema, title:name}, name, {bannerComment:"", additionalProperties:true}));
}
const walletWorkspace = JSON.parse(await readFile("contracts/wallet-workspace-v1.schema.json", "utf8"));
ajv.addSchema(walletWorkspace, "WalletWorkspace");
types.push(await compile(walletWorkspace, "WalletWorkspace", {bannerComment:""}));
const walletTypes = ["SavedWallet","WalletDirectory","WalletRemoval","WalletPortfolio","WalletOverview"];
for (const name of walletTypes) {
  names[name] = "WalletWorkspace#/$defs/" + name;
}
const dir = "src/generated/";
await mkdir(dir, {recursive:true});
await writeFile(dir + "types.ts", types.join("\n"));
// Each route imports only its own guards. The dev server prebundles the same modules.
const exports = [];
const current = new Set();
for (const [type, schema] of Object.entries(names)) {
  const guard = "is" + type;
  current.add(guard + ".cjs");
  current.add(guard + ".d.cts");
  await writeFile(dir + guard + ".cjs", standalone.default(ajv, {[guard]:schema}));
  await writeFile(dir + guard + ".d.cts", "import type {" + type + "} from './types';\n" +
    "export function " + guard + "(input: unknown): input is " + type + ";\n");
  exports.push("export {" + guard + "} from './" + guard + ".cjs';");
}
await writeFile(dir + "validate.mjs", exports.join("\n") + "\n");

// Retire only obsolete standalone guards and their generated declarations.
for (const file of await readdir(dir, {withFileTypes:true})) {
  if (!file.isFile() || current.has(file.name) || !/^(?:is\w+|validate)\.(cjs|d\.cts)$/.test(file.name)) continue;
  const content = await readFile(dir + file.name, "utf8");
  const generated = file.name.endsWith(".cjs")
    ? /^"use strict";exports\.is\w+ = validate\d+;/.test(content)
    : /^import type \{[\w,]+\} from '\.\/types';\r?\nexport function is\w+\(input: unknown\): input is /.test(content);
  if (generated) await unlink(dir + file.name);
}
