# PolySia workspace identity

The owner operates a private research workspace in a browser. The first screen centers on the current research question: which ranked wallet merits closer inspection? Show the provider scope and timestamp beside the rankings. Keep the saved selection visible through draft editing. Live execution is outside this surface.

## Visual decisions

Use a light reading surface, dark plum navigation and iris focus/action color. Tabular figures align in the table; wrapping wallet identities and clear units serve narrow displays. Native keyboard-operable controls and the installed Pico CSS foundation provide the interaction primitives. The screen-specific styles and chart-column mark belong to PolySia. The mark is editable at `polysia/static/mark.svg`. The workspace CSS owns the semantic colors, type and spacing. Components use the same definitions in discovery, inspection and the draft editor.

## Sources and alternatives

- Pico CSS 2.1.1 from the official npm release `@picocss/pico`. The vendored stylesheet and MIT notice are in `polysia/static/`. It fits semantic HTML and the existing Python runtime without a JavaScript framework. React with shadcn/ui and Base UI is the selected successor. The legacy Pico reference remains available while each migrated route is independently qualified.
- DM Sans variable Latin from `@fontsource-variable/dm-sans` 5.3.0, with its SIL Open Font License. Font and notices are served locally. No external font or analytics request is needed.
- UI/UX Pro Max was queried for a financial research workspace and a dense dashboard. Its hierarchy, legibility and keyboard guidance fit. The portfolio and enterprise marketing page patterns do not support this operator journey. Impeccable's Operate direction informs the critique of real screens.
- Use the working leaderboard as the first reference composition. Check real names, missing values, error recovery, narrow layout, focus, period changes, selections and saved drafts before expanding to additional screens. Actual user feedback remains separate.

## Operations and workspace navigation

Keep the same primary destinations and current-page indicator across discovery, exploration, wallet management and operations. On narrow displays the destinations wrap into visible rows. Each navigation target has at least 44 CSS pixels of height. A keyboard user can skip the header and reach the first action directly.

Place service readiness and the Shadow execution boundary before backup and update actions. Runtime versions and source identity come after the owner actions on a phone and alongside them on a wide screen. Success and attention states pair a semantic color with text. The React route uses the local font, Tailwind semantic colors, a Base UI button from the shadcn registry, and Lucide icons. The classic route retains Pico. The [desktop](evidence/react-operations-desktop.png) and [mobile](evidence/react-operations-mobile.png) references show the installed React route. Check the installed journey with `tests/browser/workspace-design.spec.js` and the downloaded backup with `tests/browser/owner-backup.spec.js`.
