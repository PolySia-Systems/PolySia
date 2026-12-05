# PolySia workspace identity

Use the chart-column mark and DM Sans across the private research workspace. The editable [mark](../../polysia/static/mark.svg) doubles as the local favicon. The navy navigation rail identifies the workspace. Blue marks actions and keyboard focus, and gain, loss and caution colors accompany written outcomes in Light, Dark and System appearance modes. The [semantic tokens](../../polysia/static/tokens.css) feed the installed UI and [brand board](board.html).

## Decisions and evidence

- Put the owner’s decision first. Discovery pairs each ranking with its scope, unit and observation time. Wallets pairs exact monetary and share quantities with their units and coverage. Align comparable figures with tabular numerals. Wrap identities and hashes without losing precision.
- Use one primary action per decision. Keep navigation, current location, visible focus, and 44-pixel control targets usable on a phone. Preserve available evidence through failures, mark it stale, and give the reader a recovery action.
- Operations pairs readiness with its supporting check, names the Shadow authority boundary, and shows the actual installation. Backup and update lead into their own outcomes. The runtime ledger groups package versions and immutable source identity. Review the installed page at phone and desktop widths alongside Discovery, Strategy Builder and Wallets.
- The [workspace entry](../../frontend/src/workspace.tsx) shares React, Tailwind, shadcn/Base UI and Lucide primitives across the research, simulation and Operations journeys. Change the semantic colors and typography once in the shared tokens and verify the resulting built pages.
- DM Sans variable Latin comes from `@fontsource-variable/dm-sans` 5.3.0 and ships with its [SIL Open Font License](../../polysia/static/dm-sans-license.txt). The mark and board are original PolySia assets. The release includes the notices for its bundled frontend dependencies at `/ui/third-party-notices.txt`.

UI/UX Pro Max's focus and loading-control guidance and Impeccable’s Operate guidance inform keyboard behavior and hierarchy. Test the actual installed pages and inspect their captures against the owner decisions. Record automated checks, independent critique and human feedback separately.

Operator commands use the semantic labels and terminal-native colors in `tools/ops.py`. Use `present` only for confirmed human results or actual milestones and `progress` for plain maintenance stderr. Keep provider text, paths and opaque receipts out of styled summaries. Preserve existing machine-mode defaults and exit codes. Exercise changes with `python3 -m unittest discover -s tools/tests -v` and an actual terminal before qualification.
