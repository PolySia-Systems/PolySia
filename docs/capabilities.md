# PolySia — Agent capabilities

The [capability lock](capabilities.lock.json) records verified assets and host tools. The selection table also includes planned and optional capabilities. Current frontend evidence and local skill identities are recorded in the [Operations review](reviews/react-operations.md).

## 1. Responsibility and authority

`POLYSIA_MASTER_PLAN.md` defines the product contract; `AGENTS.md` routes execution and review.
This file records which capabilities to consider, when to use them, and the evidence required before relying on them.
A skill supplies workflow instructions; a plugin distributes skills and possibly tools, hooks, or connectors.
An MCP server supplies callable capabilities; a CLI or test library runs operations. These are different dependencies.
Mentioning a capability in `AGENTS.md` neither installs it nor proves that the agent loaded it, has credentials, or can reach the target.
Third-party skill defaults do not replace project requirements, accepted decisions, user authorization, or host policy.
Do not introduce a second PRD, acceptance ledger, or autonomous orchestration system merely because a skill prefers one.

Codex documents repo-local skills under `.agents/skills/`, with richer instructions loaded when a skill is selected [S1].
Keep `AGENTS.md` short: triggers and links belong there; full third-party skill bodies stay in their packages.
Inspect applicable global guidance, plugins, hooks, and configuration on the actual execution host; a clean repository alone does not establish a clean harness.
Record the effective project-relevant behavior. Keep installation and configuration changes within the authorized project scope and preserve unrelated global settings.

## 2. Capability selection and use

The capability lock identifies the development laptop's selected, observed installations. Addy workflows apply to their named engineering tasks. UI/UX Pro Max provides local guidance for interface work. Impeccable's Operate and craft-floor guidance support rendered review. The lock records the evidence and limits of each observed installation. Build and CI dependencies remain pinned in their own lockfiles.

Install only what the current milestone needs. Revisit a selection when a concrete capability gap appears.

| Capability / kind | Trigger and intended use | Durable output | Evidence of useful operation | Initial policy |
| --- | --- | --- | --- | --- |
| Addy Osmani `source-driven-development` / skill | Version-sensitive engine, adapter, SDK, database, or framework choice | Exact versions, cited primary sources, decision and known gaps | Selected API matches the pinned dependency; a representative integration runs | First candidate for foundation work [S3, S4] |
| Addy Osmani `incremental-implementation` / skill | Implement a nontrivial accepted work packet | Small coherent change and acceptance evidence | An end-to-end slice works and can be resumed from the repository | Candidate for first implementation [S3] |
| Addy Osmani `code-review-and-quality` / skill | Independent review of a consequential change | Findings tied to the reviewed revision and product criteria | Reviewer inspects raw evidence and reproduces decisive checks | Candidate for review; does not replace the repository review protocol [S3] |
| Addy Osmani `doubt-driven-development` / skill | A fundamental uncertain choice could cause substantial rework | Claim, alternatives, independent objections and resolution | A fresh reviewer challenges the choice using evidence | On demand, orchestrator only; do not make every small change a debate [S5] |
| UI/UX Pro Max / design skill and scripts | Establish the product's design system; resolve an explicit interaction/layout gap | Brand direction, tokens, components, information hierarchy and states | Representative dense trading screens remain legible, usable and consistent | Before broad UI implementation; host-specific installation must be verified [S7] |
| Impeccable / design skill, CLI and optional hooks | Critique and polish the selected direction and implemented screens | Prioritized visual/usability findings and corrected screens | Rendered comparison against the design contract; documented disposition of findings | After initial design direction; does not independently replace it [S8] |
| Playwright Test / testing library and browser runtime | Reproduce critical browser journeys and regressions | Versioned tests, report, selected screenshots/traces | Tests exercise the installed app, persistent state and meaningful error paths | Baseline browser acceptance capability [S9, S10] |
| Native browser tool or `agent-browser` / interactive tool | Agent must inspect a rendered state or investigate a failure | Reproduction steps and relevant visual evidence | Browser can reach the actual app and observe consequences | Use one available compatible interactive route; add `agent-browser` only for a gap [S11] |
| ImageGen / image-generation capability | Distinctive visual concepts or original raster assets materially help | Selected concept/assets with provenance and usage context | Asset fits the approved direction and renders correctly | On demand; availability in another app/session is not host access [S12] |
| Context7 / documentation MCP and optional skill | Direct official documentation is cumbersome or missing from the working context | Version-matched references in the integration decision | Returned library/version is correct; consequential claims checked against upstream | Optional; ordinary official-source access remains sufficient [S13] |
| Security tools and specialist review / capability | Wallet grants, signing, secrets, account separation, deployment exposure, dependencies | Threat analysis, findings and targeted regression checks | Abuse/failure paths are exercised; material findings resolved or explicitly bounded | Required expertise at relevant milestones; choose available compatible tools then |
| Build Web Apps / OpenAI plugin | A frontend workflow supplies a demonstrated missing capability | Working repository UI and browser evidence | Respects the selected stack, product scope and deployment target | Identified official candidate; optional, deferred [S14] |

UI/UX Pro Max generates candidate design guidance; review its suitability for this product rather than treating a catalog result as brand approval.
Impeccable currently includes an executable engine and optional hooks; inspect installation writes, downloads, telemetry, and hook behavior before enabling them [S8].
Its source scan and a rendered URL scan provide different evidence. Neither alone establishes task usability or trading correctness.
Image-generated mockups are visual references. Actual data displays, controls, charts and acceptance evidence must come from the implemented product.
CLI quality remains a product requirement even when no dedicated CLI-design skill is installed. Evaluate help, progress, cancellation, errors, exit codes, noninteractive behavior and stable machine-readable output through real commands. Interactive success/warning/error cues must include textual meaning; verify semantic color and `NO_COLOR` behavior without making color necessary for comprehension or automation.

## 3. Deferred alternatives and overlap

| Candidate | Why it remains available | Why it is not an additional default |
| --- | --- | --- |
| Superpowers | Documented planning, debugging, implementation and review workflows; native Codex installation is documented [S15] | Its full lifecycle methodology overlaps this repository's loop and includes stronger workflow prescriptions. Trial a specific missing capability before adopting another orchestrator. |
| GStack | Product framing, review and browser QA; current host documentation lists Codex CLI support [S16] | Adds its own runtime, browser, hooks and workflow conventions. Select a specific capability when its benefit justifies the overlap and installation cost. |
| Matt Pocock skills | Research, domain modeling, architecture and review workflows [S17] | The complete collection introduces its own setup and issue/document conventions. Select an individual skill only when a concrete gap warrants it. |
| Addy `spec-driven-development`, `constraint-driven-development`, `context-engineering` | Useful when a specification, quality contract, or context workflow is actually missing [S3, S6] | This package already provides those contracts. Avoid repeated interviews, duplicated constraints and permanent meta-routing; add only for an unresolved need. |

Do not install multiple competing meta-routers or two copies of the same skill through different installation routes.
Addy's Codex setup specifically advises against pasting its `using-agent-skills` body into always-on guidance [S2].
Use the official Codex invocation/discovery mechanism of the selected client; third-party examples can lag client syntax.
Do not make “use all installed skills” or “re-research every tool before every task” part of the execution loop.

## 4. Phase-zero installation and proof

1. **Inventory the actual host:** OS/architecture, agent client/version, available model roles, runtime tools, effective instructions, local/global skills, MCP connections and hooks. Record availability separately from authorization.
2. **Select by current need:** map each chosen capability to a milestone outcome and an unavailable or weak existing capability. Prefer an already working compatible tool.
3. **Inspect upstream:** use the canonical source and its current installation guide; inspect the selected skill body, scripts, references, manifests, license, runtime dependencies, lifecycle hooks and external destinations. Record unresolved concerns honestly.
4. **Resolve exact revisions:** select an upstream release or immutable commit; pin installers and runtime packages too. Avoid floating `latest`, moving branch links, silent plugin updates and mutable remote symlinks in a repeatability claim.
5. **Install within scope:** prefer repo-local, portable assets/configuration. Use a provider's supported installation route where required; record any unavoidable host-scoped component and reproducible setup. Use existing authorization for routine setup; actual trust prompts and permission boundaries remain applicable.
6. **Preserve provenance:** retain required notices. If selecting individual skills, include their necessary shared references/scripts; copying only `SKILL.md` can leave a broken package. Check for duplicate names and instructions that conflict with repository decisions.
7. **Prove discovery and execution:** confirm the intended agent can discover/read the selected skill and run one representative operation. For browser tools, open the real application route; for documentation tools, resolve a pinned library; for design tools, generate or inspect a small representative artifact.
8. **Record and continue:** save exact installation commands and nonsecret settings, smoke evidence, limitations and the chosen fallback. A missing optional tool blocks only the affected capability; preserve the same product acceptance criteria.

Do not spend Phase zero auditing every listed ecosystem in full. Resolve the minimum set needed for the foundation and first visible delivery.
The Vercel Skills CLI supports listing, skill selection and agent targeting; it is an installation option, not proof of package suitability [S18].
Do not run an unrestricted “install all” command. Verify current CLI arguments and selected package contents before executing a scoped installation.
An installation success message proves installation only. A smoke check proves only the tested operation.

## 5. Portable manifest and change control

Update `docs/capabilities.lock.json` for newly installed capabilities.
Keep the readable policy here; keep exact machine-reproducible installation facts in that manifest.
For every installed capability, record these fields:

| Field | Required content |
| --- | --- |
| `name`, `kind`, `source_url`, `source_path` | Exact package identity and selected subdirectory, not just an author's name |
| `upstream_revision`, `release`, `resolved_at` | Immutable commit or equivalent artifact identity; release name if available; UTC timestamp |
| `content_sha256`, `license`, `notice_paths` | Hash of the installed artifact or reproducible file manifest, license and retained notices |
| `installer`, `installer_version`, `install_command` | Reproducible nonsecret setup, including any required runtime/package version |
| `scope`, `installed_paths`, `host_dependencies` | Repo files and any explicit host components; avoid machine-specific absolute paths for portable entries |
| `hooks`, `network_destinations`, `secret_names`, `auto_update` | Actual behavior and configuration; names only, never credential values |
| `trigger`, `fallback`, `status`, `evidence` | Intended use, equivalent alternative, state and smoke-result path tied to a revision |

Use states `candidate`, `installed-unverified`, `verified-for-scope`, `disabled`, or `blocked`; never label a whole package “safe” from a smoke test.
Record only fields applicable to that package and mark genuine unknowns explicitly.
For a managed plugin that cannot be pinned, state that limitation; preserve its observed version and repeat smoke checks after change. Do not claim identical reproduction.
Upgrade at a recorded milestone or to fix a concrete problem. Review the diff, update the manifest, and rerun affected checks; do not update silently during an acceptance run.
Evaluate additions by accepted output quality, correction cost, task duration, unwanted routing and approximate context/tool cost on a real work packet.
No comparative token, security, or quality benchmark has been performed for PolySia. Remove or disable a capability whose burden exceeds its demonstrated value.

## 6. Primary sources

These links establish documented capabilities as observed on the review date. Recheck the selected package at installation; documentation changes independently of this file.

- [S1 — OpenAI: skill discovery, locations and progressive disclosure](https://learn.chatgpt.com/docs/build-skills)
- [S2 — Addy Osmani: Codex setup and meta-router guidance](https://github.com/addyosmani/agent-skills/blob/main/docs/codex-setup.md)
- [S3 — Addy Osmani: skill catalog](https://github.com/addyosmani/agent-skills)
- [S4 — Source-driven development](https://github.com/addyosmani/agent-skills/blob/main/skills/source-driven-development/SKILL.md)
- [S5 — Doubt-driven development](https://github.com/addyosmani/agent-skills/blob/main/skills/doubt-driven-development/SKILL.md)
- [S6 — Constraint-driven development](https://github.com/addyosmani/agent-skills/blob/main/skills/constraint-driven-development/SKILL.md)
- [S7 — UI/UX Pro Max: design outputs and installation](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/blob/main/README.md)
- [S8 — Impeccable: installation, hooks, engine and project artifacts](https://github.com/pbakaus/impeccable/blob/main/README.md)
- [S9 — Playwright: testing practices](https://playwright.dev/docs/best-practices)
- [S10 — Playwright: trace evidence](https://playwright.dev/docs/trace-viewer)
- [S11 — Agent Browser: runtime and interactive workflow](https://github.com/vercel-labs/agent-browser)
- [S12 — OpenAI: visual concept and browser proof-of-concept workflow](https://learn.chatgpt.com/use-cases/idea-to-proof-of-concept)
- [S13 — Context7: Codex integration](https://github.com/upstash/context7/blob/master/docs/clients/codex.mdx)
- [S14 — Build Web Apps: official plugin identity](https://github.com/openai/plugins/blob/main/plugins/build-web-apps/.codex-plugin/plugin.json)
- [S15 — Superpowers: lifecycle workflow and Codex support](https://github.com/obra/superpowers)
- [S16 — GStack: actual host support and dependencies](https://github.com/garrytan/gstack/blob/main/docs/hosts.md)
- [S17 — Matt Pocock: skill catalog and setup](https://github.com/mattpocock/skills/blob/main/README.md)
- [S18 — Vercel Skills CLI: scoped installation options](https://github.com/vercel-labs/skills/blob/main/docs/commands.md)
