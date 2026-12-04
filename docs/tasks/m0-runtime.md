# M0 runtime and persistence

The [independent M0 review](../reviews/m0.md) covers the original G00/Q02 foundation on `725febe`. The [technical baseline](../technical-baseline.md) and repository lockfiles own current runtime identities. Use the [operator commands](../../README.md#run-the-development-release) with a fresh project for current verification.

On the December 2 Helsinki build, PostgreSQL 18.7 used a per-project Unix socket and unprivileged peer authentication. The published HTTP service was loopback-only. Separate processes observed a committed test write after restart, a rejected duplicate with SQLSTATE 23505 and zero partial writes from that transaction. Interrupted setup reported exit 130 and succeeded on retry. An unavailable database gave a redacted unhealthy result and recovered on restart. Invalid port, mismatched project and Live-enabled startup were rejected. The independent Chromium observation showed the Ops page and Shadow with Live disabled.
