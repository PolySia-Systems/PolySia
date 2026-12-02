# Staged application update

Scope Q02/A10/A12/A17. Allow the owner to request one operator-qualified, application-only release and leave the browser. The operator owns the immutable input, local image and recovery. No database or financial rollback is part of this operation.

Existing Docker Compose, the Linux host's systemd path service, Unix locks, two small project volumes and the existing status/health interfaces supply this workflow. The app reads release status and writes only a request identifier. The host controller accepts no browser-provided path, URL, image ID or command. The earlier logical backup remains available independently.

On Helsinki, the coordinator staged a compatible update between `95b4297` and `ebf2764` in a dedicated project. Installed Chrome submitted it, closed and reopened. An unrelated Origin returned 403. The host retained the request through the browser closure and recorded a failure for active simulated work. After clearing the controlled test poll, the same request completed through operator retry. Both services used the target image, the source symlink and reported revision agreed, and a paused $12 simulated replay retained its cash and zero reservation.

An independent reviewer found an accepted request could be lost during restaging and reproduced a normal CLI mutation after the final quiet check. That build was rejected. The corrected contract serializes offer withdrawal and acceptance, retains the original request, and coordinates workspace database connections with the host's maintenance lock. A persisted installation hold covers controller interruption. Rollback uses the operator's prior image and verifies the previous release before allowing another offer. Compatibility depends on both releases supporting this contract.

To reproduce, use two private Linux Compose installations, two distinct full Git archives carrying the same compatible schema/Compose definitions, and the actual qualified Docker image ID. Run the operator commands in [the recovery guide](../recovery.md). Use synthetic records, independently check retained configuration and obligations, and inspect both containers and the source symlink.
