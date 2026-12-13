// Default-deny local edges. The same rules cover aliases, lazy and type imports.
const ui = "components/ui/"
const controls = "components/controls\\.tsx$"
const blocks = "components/(metrics|identity)\\.tsx$"
const domain = "(market|format)\\.ts$"
const generated = "generated/"
const workspace = "components/workspace\\.tsx$"
const preferences = "preferences\\.ts$"
const feature = "components/(rankings|evidence|rank-chart)\\.tsx$"
const page = "discovery\\.tsx$"
const entry = "^src/main\\.tsx$"
const src = (...names) => "^src/(" + names.join("|") + ")"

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
    { name: "no-cycle", severity: "error", from: {}, to: { circular: true } },
    { name: "no-unresolved", severity: "error", from: {}, to: { couldNotResolve: true } },
    {
      name: "no-dead-modules",
      severity: "error",
      from: { path: entry },
      to: { reachable: false, path: "^src/", pathNot: [entry, "\\.d\\.cts$"] },
    },
    {
      name: "no-orphans",
      severity: "error",
      from: { path: "^src/", pathNot: [entry, "\\.d\\.cts$"], orphan: true },
      to: {},
    },
  ],
  required: [
    {
      name: "shared-financial-display",
      severity: "error",
      module: { path: src(feature) },
      to: { path: src("components/metrics\\.tsx$") },
    },
    {
      name: "generated-validation",
      severity: "error",
      module: { path: src(preferences, "research\\.ts$") },
      to: { path: src("generated/contracts\\.cjs$") },
    },
    {
      name: "single-transport",
      severity: "error",
      module: { path: src(preferences, "research\\.ts$") },
      to: { path: src("api\\.ts$") },
    },
  ],
  allowedSeverity: "error",
  allowed: [
    { from: { path: entry }, to: { path: src("App\\.tsx$", "index\\.css$") } },
    {
      from: { path: src("App\\.tsx$") },
      to: { path: src(workspace, controls, ui, preferences, page) },
    },
    {
      from: { path: src(page) },
      to: {
        path: src(ui, controls, workspace, domain, feature, "(comparison|use-rankings)\\.ts$"),
      },
    },
    {
      from: { path: src(feature) },
      to: { path: src(ui, controls, blocks, domain, "comparison\\.ts$") },
    },
    { from: { path: src(blocks) }, to: { path: src(ui, domain) } },
    {
      from: { path: src(workspace) },
      to: { path: [src(controls, "preferences\\.ts$"), "^\\.\\./brand/"] },
    },
    { from: { path: src(ui, controls) }, to: { path: src(ui) } },
    {
      from: { path: src("use-rankings\\.ts$") },
      to: { path: src(domain, "(comparison|research)\\.ts$") },
    },
    { from: { path: src("comparison\\.ts$") }, to: { path: src(domain) } },
    { from: { path: src("research\\.ts$") }, to: { path: src(domain, "api\\.ts$", generated) } },
    { from: { path: src("preferences\\.ts$") }, to: { path: src("api\\.ts$", generated) } },
    { from: { path: src(domain) }, to: { path: src(generated) } },
    { from: { path: entry }, to: { path: "^node_modules/react-dom/" } },
    {
      from: { path: src(ui) },
      to: { path: "^node_modules/(@base-ui/react|cn|class-variance-authority)/" },
    },
    {
      from: { path: src(ui, controls, blocks, feature, page, workspace) },
      to: { path: "^node_modules/lucide-react/" },
    },
    {
      from: {
        path: src(
          ui,
          controls,
          blocks,
          feature,
          page,
          workspace,
          preferences,
          "(comparison|use-rankings)\\.ts$"
        ),
      },
      to: { path: "^node_modules/react/" },
    },
    {
      from: { path: [entry, src(preferences, "use-rankings\\.ts$")] },
      to: { path: "^node_modules/@tanstack/react-query/" },
    },
    {
      from: { path: src("components/rankings\\.tsx$") },
      to: { path: "^node_modules/@tanstack/react-table/" },
    },
    {
      from: { path: src("components/(rank-chart|ui/chart)\\.tsx$") },
      to: { path: "^node_modules/recharts/" },
    },
    { from: { path: src(generated) }, to: { path: "^node_modules/ajv(-formats)?/" } },
  ],
}
