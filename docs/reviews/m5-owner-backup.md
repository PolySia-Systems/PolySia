# Owner backup and download

**Verdict** ACCEPT for A10/A12/A17 owner download, independent operator backup and bounded logical restore at `90914b3d2cfdf3301f105454fb0feb0d0578ce43` relative to `75ee56afc4d05c278d60db7254bcf47ccc52b9d3`. Independent review used separate Helsinki resources and synthetic data.

In Chrome at 390 pixels and desktop width, the reviewer downloaded 10,443 bytes, verified SHA-256 `eb7a62cd4a67136d81b29979f2e09a7502ab99f194e2072d956a6e5277a9ae3d` independently and restored the archive into a fresh database. The test marker and month setting at revision 27 survived. The first candidate lost a prepared download when another attempt failed. The correction retained its URL, digest and observation time after HTTP 503. It also rejected an equal-length corrupted response and recovered on retry.

Three storage tests and one browser test passed. A concurrent insert stayed outside the captured database snapshot. A competing backup, unsupported table, reduced file-size ceiling, cross-origin request and unsupported method were rejected. The independent CLI completed another 10,443-byte snapshot with only PostgreSQL running. Both paths use the same schema guard and PostgreSQL 18 archive generator. The application uses the nobody OS/database role; that database role owns the workspace. The web service has no Docker socket.

On a separate executor drill, a real browser download of a two-draft fixture restored the same pending joint replay and its hold with $2.020000 reserved and $4.04 shared cash. The coordinator reran the three storage checks after combining this feature with the joint replay. Fresh PostgreSQL qualification also exposed the official image's temporary initialization server accepting readiness probes before restart. The integrated container health check now waits for PostgreSQL as PID 1; fresh setup and migration succeeded.

The download is private plaintext. The size fault used a lower injected ceiling; a 256 MiB transfer and a physical replacement host were not tested. See [the operating drill](../tasks/m5-owner-backup.md).
