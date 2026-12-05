# PolySia workspace identity

Use the chart-column mark and DM Sans across the private research workspace. The editable [mark](../../polysia/static/mark.svg) doubles as the local favicon. Dark plum identifies the workspace, iris identifies actions and focus, and green and amber accompany written outcomes. The [semantic tokens](../../polysia/static/tokens.css) feed the installed UI and [brand board](board.html).

## Decisions and evidence

- Put the owner’s decision first. Discovery pairs each ranking with its scope, unit and observation time. Wallets pairs exact monetary and share quantities with their units and coverage. Align comparable figures with tabular numerals. Wrap identities and hashes without losing precision.
- Use one primary action per decision. Keep navigation, current location, visible focus, and 44-pixel control targets usable on a phone. Preserve available evidence through failures, mark it stale, and give the reader a recovery action.
- Operations pairs readiness with its supporting check, names the Shadow authority boundary, and shows the actual installation. Backup and update lead into their own outcomes. The plum-headed runtime ledger groups versions and immutable source identity for diagnosis. On phones it follows the actions. The [desktop](evidence/operations-modern-desktop.png) and [mobile](evidence/operations-modern-mobile.png) examples provide the installed reference layout.
- Use the selected React, Tailwind, shadcn/Base UI and Lucide primitives for migrated workflows. Existing discovery and simulation surfaces use Pico CSS 2.1.1, vendored from the official npm release with its [MIT notice](../../polysia/static/pico-license.txt). Share canonical color and type tokens across these surfaces.
- DM Sans variable Latin comes from `@fontsource-variable/dm-sans` 5.3.0 and ships with its [SIL Open Font License](../../polysia/static/dm-sans-license.txt). The mark and board are original PolySia assets. The release includes the notices for its bundled frontend dependencies at `/ui/third-party-notices.txt`.

UI/UX Pro Max's focus and loading-control guidance and Impeccable’s Operate guidance inform keyboard behavior and hierarchy. Test the actual installed pages and inspect their captures against the owner decisions. Record automated checks, independent critique and human feedback separately.

Operator commands use the semantic labels and terminal-native colors in `tools/ops.py`. Use `present` only for confirmed human results or actual milestones and `progress` for plain maintenance stderr. Keep provider text, paths and opaque receipts out of styled summaries. Preserve existing machine-mode defaults and exit codes. Exercise changes with `python3 -m unittest discover -s tools/tests -v` and an actual terminal before qualification.
