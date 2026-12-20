# Capability discovery

Read the active repository instructions and check applicable subdirectory rules before editing. Discover tools in the current client by the capability the task needs. Check for an available connector or native command before adding a tool. A missing registration, unavailable session and denied operation are different limits. Record the observed failure and use a supported alternative within the same authority.

Use the [assignment route](../POLYSIA_EXECUTION_SETUP.md#assign-work) and [qualified runtime](technical-baseline.md). Confirm tools and versions in the assigned checkout. Start with the smallest example that could expose the failure.

| Task | First check | Limit and fallback |
| --- | --- | --- |
| Local change | After [setup](../README.md#preview-discovery), run `python tools/check.py` from the root. | Read pending work. For a missing frontend graph run `npm run contracts` in the prepared frontend. Only [full qualification](../POLYSIA_EXECUTION_SETUP.md#full-repository-check) clears installed scope. |
| Assignment or role | Compare the [routing table](../POLYSIA_EXECUTION_SETUP.md#assign-work) and named TOML through the same local command. | Static checks cannot establish runtime selection. Verify the actual invocation and use the documented fallback if unavailable. |
| Browser behavior | Exercise the affected task using the locked Playwright setup, including recovery. | Use controlled fixtures for local feedback. Reserve installed effects for verified targets. Apply [interaction checks](product-interaction-requirements.md#required-check) to graphical changes. |
| Financial policy or recovery | Trace [decision rights](architecture.md#decision-rights). Compare an exact boundary and one adjacent refusal with the existing isolated tests. | Route protected work to the core executor. Follow [recovery](recovery.md) on an authorized fixture. Missing evidence keeps the affected stage open. |

Use a named or applicable skill for its intended task. Read its current instructions before relying on it. Check version compatibility, provenance, licenses and security boundaries. Install only reviewed, pinned skills needed for the stage through the supported route. Record verified versions with the assignment. Repository skills normally live under `.agents/skills/`. Keep third-party skill bodies out of Git. Use Context7 when connected for version-specific documentation. Pin selected dependencies only and qualify a representative task and recovery.
