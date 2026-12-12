FROM node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS frontend
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json ./
RUN test "$(node --version)" = v26.15.0 && test "$(npm --version)" = 11.21.3 && npm ci --engine-strict --ignore-scripts --no-audit --no-fund
COPY docs/api/selection-review-v1.schema.json /docs/api/selection-review-v1.schema.json
COPY polysia/static/tokens.css polysia/static/dm-sans-license.txt /polysia/static/
COPY frontend/ ./
RUN npm run lint:hooks && npm run build

FROM ghcr.io/astral-sh/uv:0.13.15@sha256:9e1afff0fa28872489c48436636abdb8b81f1a7cb4ad2052e73cb28b834f0027 AS uv
FROM postgres:19.0-trixie@sha256:4ea94de574c17f0372722806c949757050fbb1cd7648410fe45d6bba275cc00e AS pgclient
# Only pg_dump and the client libraries absent from the pinned Trixie Python runtime.
RUN set -eu; mkdir -p /pgclient/lib /pgclient/licenses; \
    cp /usr/lib/postgresql/19/bin/pg_dump /pgclient/; \
    cp /usr/share/doc/postgresql-client-19/copyright /pgclient/licenses/postgresql-client-19; \
    for lib in libpq.so.5 libgssapi_krb5.so.2 libldap.so.2 libkrb5.so.3 libk5crypto.so.3 \
               libcom_err.so.2 libkrb5support.so.0 liblber.so.2 libsasl2.so.2 libkeyutils.so.1; do \
      path=$(readlink -f "/usr/lib/x86_64-linux-gnu/$lib"); cp "$path" "/pgclient/lib/$lib"; \
      pkg=$(dpkg-query -S "$path" | cut -d: -f1); cp "/usr/share/doc/$pkg/copyright" "/pgclient/licenses/$pkg"; \
    done

FROM python:3.14.11-slim-trixie@sha256:03d49e06b761277805c529646a538515c22d7b1e2240fc62b704b0e027a2ae2e
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=from=uv,source=/uv,target=/usr/local/bin/uv,ro uv sync --locked --no-dev --no-build --no-cache
COPY --from=pgclient /pgclient /opt/pgclient
COPY polysia ./polysia
COPY --from=frontend /ui/dist/ ./polysia/ui/
ENV PATH="/app/.venv/bin:${PATH}" PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER 65534:65534
RUN --mount=from=frontend,source=/ui/dist,target=/tmp/clean-ui,ro \
    test -s polysia/ui/third-party-notices.md && diff -qr /tmp/clean-ui polysia/ui
RUN LD_LIBRARY_PATH=/opt/pgclient/lib /opt/pgclient/pg_dump --version | grep -F 'pg_dump (PostgreSQL) 19.0 '
CMD ["python", "-m", "polysia.web"]
