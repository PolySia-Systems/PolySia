import { readFileSync } from "node:fs"

// Resolve the application entry from Vite's HTML instead of naming a source file.
const [, entry] = readFileSync("index.html", "utf8").match(
  /<script\b[^>]*\bsrc="\/(src\/app\/[^"]+)"/
)
const root = "^" + entry.replaceAll(".", "\\.") + "$"
const feature = "^src/features/([^/]+)/"
const page = feature + "[^/]+\\.tsx$"
const view = "^src/(?:components/|financial/|workspace/|features/[^/]+/(?:ui/|[^/]+\\.tsx$))"
const state = "^src/features/[^/]+/(?:state|navigation)/"
const platform = "^src/platform/"
const clients = "^src/(?:platform/workspace|features/[^/]+/data)/"
const ui = "^src/components/ui/"
const design = "^src/components/"
const shared = "^src/(?:components/|financial/|domain/|platform/format/)"
const roles = [
  "^src/(?:app|components|domain|financial|workspace|generated)/",
  platform + "(?:preferences|navigation|workspace|format|transport)/",
  page,
  feature + "(?:data|model|navigation|state|ui)/",
]
const modules = "^node_modules/"
const edge = (path, target) => ({ from: { path }, to: { path: target } })

export default {
  options: {
    parser: "swc",
    tsConfig: { fileName: "tsconfig.app.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "default", "browser"],
    },
    doNotFollow: { path: "node_modules" },
  },
  forbidden: [
    // Also classify leaves with no outgoing edge, including disconnected modules.
    ...[false, true].map((orphan) => ({
      name: orphan ? "unclassified-orphan" : "unclassified-module",
      severity: "error",
      from: { path: "^src/", pathNot: roles, orphan },
      to: {},
    })),
    {
      name: "neutral-amounts",
      severity: "error",
      from: {
        path: "^src/(?:domain/(?:amounts|edits|follower|interval|study)|financial/decimal)[.]ts$",
      },
      to: { path: "^src/domain/strategy[.]ts$", reachable: true },
    },
    {
      name: "activation-independent-of-editor",
      severity: "error",
      from: { path: "^src/features/builder/state/use-activation[.]ts$" },
      to: { path: "^src/features/builder/state/use-builder[.]ts$", reachable: true },
    },
    {
      name: "operation-runtime-at-boundary",
      severity: "error",
      from: { path: "^src/", pathNot: [clients, "^src/generated/"] },
      to: { path: "^src/generated/api/sdk\\.gen\\.ts$", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "named-sdk-imports",
      severity: "error",
      from: { path: clients },
      to: { path: "^src/generated/api/sdk\\.gen\\.ts$", dynamic: true },
    },
    {
      name: "no-cycle",
      severity: "error",
      from: { pathNot: "^src/generated/" },
      to: { circular: true },
    },
    { name: "resolve-every-import", severity: "error", from: {}, to: { couldNotResolve: true } },
    {
      name: "no-dead-modules",
      severity: "error",
      from: { path: root },
      to: {
        reachable: false,
        path: "^src/",
        pathNot: [root, "^src/generated/(?:checks/|api/index[.]ts$)", "\\.d\\.[cm]?ts$"],
      },
    },
    {
      name: "feature-isolation",
      severity: "error",
      from: { path: feature },
      to: { path: "^src/features/", pathNot: "^src/features/$1/" },
    },
  ],
  allowedSeverity: "error",
  allowed: [
    // Composition roots import public features. Each feature controls its own layout.
    { from: { path: "^src/app/" }, to: { path: "^src/domain/", dependencyTypes: ["type-only"] } },
    edge("^src/app/", [
      "^src/(?:app|workspace|components|platform/(?:preferences|navigation))/",
      page,
    ]),
    edge(page, [shared, "^src/workspace/", "^src/features/[^/]+/(?:model|state|ui|navigation)/"]),
    edge(feature + "ui/", [shared, feature + "(?:model|ui|state)/"]),
    edge(feature + "state/", [feature + "(?:model|state|navigation|data)/", "^src/domain/"]),
    edge(feature + "navigation/", [
      feature + "(?:navigation|model)/",
      "^src/(?:domain|platform/navigation)/",
    ]),
    edge(feature + "data/", [feature + "(?:data|model)/", "^src/domain/"]),
    edge(feature + "model/", [
      feature + "model/",
      "^src/domain/",
      "^src/generated/api/types[.]gen[.]ts$",
    ]),
    edge(
      [platform + "preferences/", feature + "state/", "^src/financial/state/"],
      platform + "workspace/"
    ),
    edge(clients, ["^src/generated/api/(?:sdk|types)[.]gen[.]ts$", platform + "transport/"]),
    edge(platform + "transport/", [
      "^src/generated/api/(?:client/index|types[.]gen)[.]ts$",
      "^src/generated/(?:operations|errors|tape)[.]json$",
    ]),
    edge("^src/features/shared/ui/start[.]tsx$", "^src/generated/tape[.]json$"),
    edge("^src/domain/amounts[.]ts$", "^src/generated/money[.]json$"),
    edge("^src/features/discovery/model/scope[.]ts$", "^src/generated/search[.]json$"),
    edge("^src/generated/api/", "^src/generated/api/"),
    edge(platform + "transport/values[.]ts$", modules + "@tanstack/react-query/"),
    edge(platform + "([^/]+)/", platform + "$1/"),
    edge("^src/workspace/", [
      "^src/workspace/",
      design,
      platform + "(?:preferences|format|navigation)/",
      "^src/domain/",
      "^\\.\\./brand/",
    ]),
    edge("^src/financial/", shared),
    edge("^src/domain/", [
      "^src/domain/",
      "^src/generated/(?:api/types[.]gen[.]ts|(?:metrics|entry|observation|signals|limits|choices|defaults)[.]json)$",
    ]),
    edge(platform + "workspace/", "^src/domain/"),
    edge(ui, ui),
    edge("^src/components/(?!ui/)", design),

    // External capabilities belong only to the roles that use them.
    edge("^src/app/", modules + "react-dom/"),
    edge("^src/workspace/", modules + "react-dom/(?:index|cjs/react-dom[.][^/]+)\\.js$"),
    edge(ui, modules + "(?:@base-ui/react|cn|class-variance-authority)/"),
    edge(["^src/app/", view], modules + "lucide-react/"),
    edge(
      [view, state, "^src/app/", platform + "(?:preferences|navigation|workspace)/"],
      modules + "react/"
    ),
    edge(
      [
        "^src/app/",
        feature + "state/",
        "^src/financial/state/",
        platform + "(?:preferences|workspace)/",
      ],
      modules + "@tanstack/react-query/"
    ),
    edge(feature + "ui/", modules + "@tanstack/react-table/"),
    edge([ui, feature + "ui/"], modules + "recharts/"),
    edge("^src/generated/", modules + "ajv(?:-formats)?/"),
  ],
}
