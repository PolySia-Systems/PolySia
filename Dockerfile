FROM ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f AS uv
FROM postgres:19.0-trixie@sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8 AS pgclient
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

FROM python:3.15.3-slim-trixie@sha256:0f67aa500f18586fe4e9bb124c4431661e28e5254fddab76027fc8b8fc751b8a AS runtime
FROM python:3.15.3-trixie@sha256:75ff2c421ef26d5a83ea3bfa5296d8fb66942745325809744f930547dc74067d AS dependencies
COPY --from=runtime /usr/local/ /usr/local/
WORKDIR /app
COPY pyproject.toml uv.lock ./
COPY tools/sync.py tools/
RUN --mount=from=uv,source=/uv,target=/usr/local/bin/uv,ro \
    python tools/sync.py && .venv/bin/python -B -c 'import ckzg, nautilus_trader, polymarket'

FROM runtime AS core
WORKDIR /app
COPY pyproject.toml uv.lock ./
COPY --from=dependencies /app/.venv ./.venv
COPY --from=pgclient /pgclient /opt/pgclient
COPY polysia ./polysia
RUN install -d -o 65534 -g 65534 -m 0700 /run/polysia-orders/writer
ENV PATH="/app/.venv/bin:${PATH}" PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER 65534:65534
RUN LD_LIBRARY_PATH=/opt/pgclient/lib /opt/pgclient/pg_dump --version | grep -F 'pg_dump (PostgreSQL) 19.0 '
CMD ["python", "-m", "polysia.server"]

FROM core
COPY --from=graphical /build/frontend/dist/ ./polysia/ui/
COPY --from=graphical /build/assets.sha256 ./assets.sha256
