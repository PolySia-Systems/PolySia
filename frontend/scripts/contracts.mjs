import {readFile, mkdir, writeFile} from "node:fs/promises";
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
const research = JSON.parse(await readFile("contracts/research.openapi.json", "utf8"));
const schemas = {...components.schemas, ...research.components.schemas, JointPeriodReport: jointPeriod, JointForwardReport: jointForward, SavedDraft: savedDraft, RunDirectoryPage: directory, SelectionReview: selection, WalletLookup: walletLookup, WalletPositionPage: walletPositions, MarketRules: marketRules};
const coverageFile = "observation-coverage-v1.schema.json";
const coverage = JSON.parse(await readFile("contracts/" + coverageFile, "utf8"));
for (const [type, name] of Object.entries({
  IndependentRun: "independent-run", IndependentPeriod: "independent-period",
  JointReplayReport: "joint-replay", RecordedSource: "recorded-source",
})) {
  schemas[type] = JSON.parse(await readFile("contracts/" + name + ".schema.json", "utf8"),
    (_key, value) => value?.$ref === coverageFile ? coverage : value);
}
const ajv = new Ajv2020({code:{source:true}});
addFormats(ajv, ["date-time", "uuid"]);
const names = {};
const types = [];
const guards = [];
for (const [name, schema] of Object.entries(schemas)) {
  ajv.addSchema(schema, name);
  names["is" + name] = name;
  types.push(await compile({...schema, title:name}, name, {bannerComment:"", additionalProperties:true}));
  guards.push("export function is" + name + "(input: unknown): input is " + name + ";");
}
const walletWorkspace = JSON.parse(await readFile("contracts/wallet-workspace-v1.schema.json", "utf8"));
ajv.addSchema(walletWorkspace, "WalletWorkspace");
types.push(await compile(walletWorkspace, "WalletWorkspace", {bannerComment:""}));
const walletTypes = ["SavedWallet","WalletDirectory","WalletRemoval","WalletPortfolio","WalletOverview"];
for (const name of walletTypes) {
  names["is" + name] = "WalletWorkspace#/$defs/" + name;
  guards.push("export function is" + name + "(input: unknown): input is " + name + ";");
}
const dir = "src/generated/";
await mkdir(dir, {recursive:true});
await writeFile(dir + "types.ts", types.join("\n"));
await writeFile(dir + "validate.cjs", standalone.default(ajv, names));
await writeFile(dir + "validate.d.cts",
  "import type {" + [...Object.keys(schemas), ...walletTypes].join(",") + "} from './types';\n" + guards.join("\n") + "\n");
