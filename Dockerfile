FROM ghcr.io/astral-sh/uv:0.13.16@sha256:492bbd8e3e2c99944a4c1d7b27710e89394d969552b744997797029223094c09 AS uv
FROM postgres:19.0-trixie@sha256:ffa9a6909478743bc0d0ad74a0540bba05b2986730665aa4ad8b092ec0422553 AS pgclient
# Only pg_dump and the client libraries absent from the pinned Trixie Python runtime.
RUN set -eu; mkdir -p /pgclient/lib /pgclient/licenses; \
    cp /usr/lib/postgresql/19/bin/pg_dump /pgclient/; \
    cp /usr/share/doc/postgresql-client-19/copyright /pgclient/licenses/postgresql-client-19; \
    for lib in libpq.so.5 libgssapi_krb5.so.2 libldap.so.2 libkrb5.so.3 libk5crypto.so.3 \
               libcom_err.so.2 libkrb5support.so.0 liblber.so.2 libsasl2.so.2 libkeyutils.so.1; do \
      path=$(readlink -f "/usr/lib/x86_64-linux-gnu/$lib"); cp "$path" "/pgclient/lib/$lib"; \
      pkg=$(dpkg-query -S "$path" | cut -d: -f1); cp "/usr/share/doc/$pkg/copyright" "/pgclient/licenses/$pkg"; \
    done

FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS graphical
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm install --prefix /tools --ignore-scripts --no-fund --no-audit npm@12.2.3 && \
    node /tools/node_modules/npm/bin/npm-cli.js ci --no-fund --no-audit --ignore-scripts
ENV PATH="/tools/node_modules/.bin:${PATH}"
COPY frontend/generator/package*.json ./generator/
RUN --mount=type=cache,target=/root/.npm npm ci --prefix generator --ignore-scripts --no-fund --no-audit
COPY contracts/ ../contracts/
COPY brand/ ../brand/
COPY frontend/ ./
RUN --network=none test ! -e .contracts && test ! -e dist && test ! -e src/generated && \
    npm run build && \
    find dist -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > /build/assets.sha256

FROM python:3.14.11-slim-trixie@sha256:03d49e06b761277805c529646a538515c22d7b1e2240fc62b704b0e027a2ae2e AS core
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=from=uv,source=/uv,target=/usr/local/bin/uv,ro uv sync --locked --no-dev --no-build --no-cache
COPY --from=pgclient /pgclient /opt/pgclient
COPY polysia ./polysia
ENV PATH="/app/.venv/bin:${PATH}" PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER 65534:65534
RUN LD_LIBRARY_PATH=/opt/pgclient/lib /opt/pgclient/pg_dump --version | grep -F 'pg_dump (PostgreSQL) 19.0 '
CMD ["python", "-m", "polysia.server"]

FROM core
COPY --from=graphical /build/frontend/dist/ ./polysia/ui/
COPY --from=graphical /build/assets.sha256 ./assets.sha256
