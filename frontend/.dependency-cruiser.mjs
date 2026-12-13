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
    {
      name: "one-operation-owner",
      severity: "error",
      from: { path: clients },
      module: { path: "^src/generated/.*\\.cjs$", numberOfDependentsMoreThan: 1 },
    },
    {
      name: "operation-runtime-at-boundary",
      severity: "error",
      from: { path: "^src/", pathNot: clients },
      to: { path: "^src/generated/.*\\.cjs$", dependencyTypesNot: ["type-only"] },
    },
    { name: "no-cycle", severity: "error", from: {}, to: { circular: true } },
    { name: "resolve-every-import", severity: "error", from: {}, to: { couldNotResolve: true } },
    {
      name: "no-dead-modules",
      severity: "error",
      from: { path: root },
      to: { reachable: false, path: "^src/", pathNot: [root, "\\.d\\.[cm]?ts$"] },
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
    edge(feature + "model/", [feature + "model/", "^src/(?:domain|generated)/"]),
    edge([platform + "preferences/", feature + "state/"], platform + "workspace/"),
    edge(clients, ["^src/generated/", platform + "transport/"]),
    edge(platform + "([^/]+)/", platform + "$1/"),
    edge("^src/workspace/", [
      "^src/workspace/",
      design,
      platform + "(?:preferences|format|navigation)/",
      "^src/domain/",
      "^\\.\\./brand/",
    ]),
    edge("^src/financial/", shared),
    edge("^src/domain/", ["^src/domain/", "^src/generated/"]),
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
      ["^src/app/", feature + "state/", platform + "(?:preferences|workspace)/"],
      modules + "@tanstack/react-query/"
    ),
    edge(feature + "ui/", modules + "@tanstack/react-table/"),
    edge([ui, feature + "ui/"], modules + "recharts/"),
    edge("^src/generated/", modules + "ajv(?:-formats)?/"),
  ],
}
