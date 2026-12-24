# Add the locked test group to the exact image used by this QA installation.
ARG APP_IMAGE
FROM ${APP_IMAGE}
USER root
RUN --mount=from=qa-uv,source=/uv,target=/bin/uv,ro \
    uv export --locked --only-group test --no-emit-project -o /tmp/test.txt && \
    uv pip install --python /app/.venv/bin/python --no-deps --require-hashes --no-build --no-cache -r /tmp/test.txt && \
    uv pip check --python /app/.venv/bin/python && rm /tmp/test.txt
USER 65534:65534
