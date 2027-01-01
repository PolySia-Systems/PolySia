# PolySia

## Overview

The [entry](frontend/index.html) is intentionally empty. Place the approved Premier Plus document here first. Its rendered content is the sole visual reference. Preserve it as real behavior is attached. Keep prototype data, credentials and simulated effects out of the product. Follow the [UI workflow](docs/capabilities.md#ui-skill-policy).

## Verify the design source

Obtain the owner-provided offline file named `PolySia-Premier-Plus.html` from the execution workspace under outputs. On a clean checkout request the matching artifact from the owner if missing. Run `Get-FileHash -Algorithm SHA256 -LiteralPath .\outputs\PolySia-Premier-Plus.html` there, or use sha256sum on the same file. The required SHA-256 is `7af800f290a8191f704639e4bde4b8634d03ea4d5cfdff376f1f7e549c3a0680`. Keep sample data and scripts outside the app. If the file is absent or the hash differs, hold the affected visual transfer. Do not infer the design from the installed UI, prior screenshots, component examples or registry templates.

Check the source independently. Compare the rendered product at the same viewport, zoom, font availability, theme, input data and application state. Review all differences. Preserve real warnings, unavailable evidence, permission decisions and recovery. Obtain explicit review for production states absent from the source.

## Colors

Use the approved theme values. Keep amounts, direction and operation status legible without color.

## Typography

Preserve identity, exact value, unit, sign, precision and evidence status across refresh and reflow. Use [exact arithmetic](frontend/src/domain/amounts.ts).

## Layout

Use the approved document to determine hierarchy, positioning, breakpoints and density. Check focus, touch, keyboard access, zoom and recovery in every affected task. Preserve the [Shadow decision](docs/product-interaction-requirements.md#shadow-decision).

## Components

Bind the [existing behavior](docs/architecture.md#composable-ui-architecture) to the approved elements. Verify the [required checks](docs/product-interaction-requirements.md#required-check) and qualify the [browser journeys](frontend/tests/check-browser.mjs) before release. The empty entry has no visual or operational approval.
