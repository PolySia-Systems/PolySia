# Add the locked test group to the exact image used by this QA installation.
ARG APP_IMAGE
FROM ${APP_IMAGE}
USER root
RUN --mount=from=qa-uv,source=/uv,target=/bin/uv \
    uv sync --locked --no-dev --group test --no-build --no-cache
USER 65534:65534
