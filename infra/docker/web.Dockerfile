# apps/web — Vite/React SPA, built to a static bundle and served by nginx (no Bun runtime in the
# final image; nothing in this app runs server-side JavaScript).
#
# Build from the repo root:
#   docker build -f infra/docker/web.Dockerfile -t studafy/web .

# QA-053: base images are pinned by tag and digest (the multi-arch index), written out in each FROM
# so Dependabot can propose bumps; change both together.
# nginx 1.30: the current stable line. QA-073: 1.28 is superseded, and its last image (nginx
# 1.28.3-r1) carries five fixed HIGH nginx CVEs that `apk upgrade` cannot reach, since that
# package comes from nginx.org's repository, not Alpine's.

FROM oven/bun:1.3.14-alpine@sha256:5acc90a93e91ff07bf72aa90a7c9f0fa189765aec90b47bdbf2152d2196383c0 AS build
WORKDIR /app

# Baked into the bundle at build time (Vite inlines `import.meta.env.VITE_*` at build, not runtime —
# unlike the api/workers services, a static SPA has no server process left to read an env var from after
# this point). VITE_RELEASE_VERSION is the deployed commit (fly-production-deploy.yml passes
# github.sha), so a captured error's Sentry release lines up with the deploy that shipped it (see
# `apps/web/src/lib/monitoring/config.ts`); VITE_SENTRY_DSN, SENTRY_ORG, and SENTRY_PROJECT go
# unset in the `containers.yml` validation build, which is fine — see that file's own doc comment on
# degrading to "monitoring disabled" without one. SENTRY_AUTH_TOKEN is deliberately not an ARG (ARGs
# land in the image's build history): it is mounted as a BuildKit secret, in scope only for the RUN
# step that actually runs `vite build`.
ARG VITE_RELEASE_VERSION=unknown
ARG VITE_SENTRY_DSN
ARG SENTRY_ORG
ARG SENTRY_PROJECT
ENV VITE_RELEASE_VERSION=${VITE_RELEASE_VERSION} \
    VITE_SENTRY_DSN=${VITE_SENTRY_DSN} \
    SENTRY_ORG=${SENTRY_ORG} \
    SENTRY_PROJECT=${SENTRY_PROJECT}
# Endpoint/feature overrides. infra/fly/web.toml's [build.args] and fly-production-deploy.yml pass
# the production values; the root compose.yml local stack passes the first three.
# Deliberately ARG-only, not ENV: apps/web/src/lib/config.ts falls back with `??`, which an
# empty-string ENV would defeat, so the build RUN below unsets any left empty. An unset
# VITE_TURNSTILE_SITE_KEY falls back to Cloudflare's always-pass test key, which a deployed tier must
# never ship: apps/api rejects that key's tokens once a real TURNSTILE_SECRET_KEY is set.
ARG VITE_API_BASE_URL
ARG VITE_REALTIME_BASE_URL
# "true" turns the realtime WebSocket on; unset leaves it off (apps/web/src/lib/config.ts).
ARG VITE_REALTIME_ENABLED
ARG VITE_ENABLE_MOCK_AUTH
ARG VITE_TURNSTILE_SITE_KEY
# The public site's origin, named as every page's canonical address (apps/web/src/lib/config.ts).
ARG VITE_SITE_ORIGIN
# The marketing site's contact address; unset shows a "not configured" notice, never an invented one.
ARG VITE_MARKETING_CONTACT_EMAIL
# The tier Sentry files the bundle's errors under (production on fly); unset falls
# back to Vite's build mode.
ARG VITE_SENTRY_ENVIRONMENT

# See infra/docker/api.Dockerfile for why this is a single COPY rather than a manifest-first split.
COPY . .

# --ignore-scripts: see infra/docker/api.Dockerfile — same reasoning, no dependency here needs a
# postinstall script (including vite's esbuild, which resolves its platform binary through
# optionalDependencies, not postinstall).
# Retried, because this step reaches the network and the registry is not perfectly reliable. CI has
# failed here with "Fail extracting tarball" on storybook — a packages/ui devDependency that no
# image in this repo uses at runtime, but which every image installs anyway because
# --frozen-lockfile resolves the whole workspace graph. With fail-fast on the build matrix, one bad
# download turns into six red jobs and a human re-running until the dice land.
#
# Three attempts, 0/5/15s backoff. A genuine lockfile mismatch still fails, just three times slower
# — the right trade, since that case is rare and loud while the flake is common and silent.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    for delay in 0 5 15; do \
      [ "$delay" = 0 ] || { echo "bun install failed; retrying in ${delay}s"; sleep "$delay"; }; \
      bun install --frozen-lockfile --ignore-scripts && exit 0; \
    done; \
    echo "bun install failed after 3 attempts" >&2; exit 1

# Pre-build workspace deps that turbo fails to schedule in filtered runs (turbo 2.10.3 bug).
RUN bun run --cwd packages/constants build \
 && bun run --cwd packages/shared-schemas build \
 && bun run --cwd packages/attendance-reporting build
# turbo builds @studafy/ui first (turbo.json: dependsOn ["^build"]) because
# apps/web/package.json declares it as a dependency, then apps/web's `vite build` itself.
#
# The secret mount is optional (id not required): when the caller passes `--secret
# id=sentry_auth_token,...` (fly-production-deploy.yml's release build), the file exists and its
# contents become SENTRY_AUTH_TOKEN for this RUN step only. When it doesn't (containers.yml's
# validation build), the file is simply absent and the `[ -f ... ]` guard leaves the variable unset
# — vite.config.ts's own sentryReleaseUploadEnabled check is what actually turns the upload off.
RUN --mount=type=secret,id=sentry_auth_token \
    if [ -f /run/secrets/sentry_auth_token ]; then \
      export SENTRY_AUTH_TOKEN="$(cat /run/secrets/sentry_auth_token)"; \
    fi; \
    [ -n "$VITE_API_BASE_URL" ] || unset VITE_API_BASE_URL; \
    [ -n "$VITE_REALTIME_BASE_URL" ] || unset VITE_REALTIME_BASE_URL; \
    [ -n "$VITE_REALTIME_ENABLED" ] || unset VITE_REALTIME_ENABLED; \
    [ -n "$VITE_ENABLE_MOCK_AUTH" ] || unset VITE_ENABLE_MOCK_AUTH; \
    [ -n "$VITE_TURNSTILE_SITE_KEY" ] || unset VITE_TURNSTILE_SITE_KEY; \
    [ -n "$VITE_SITE_ORIGIN" ] || unset VITE_SITE_ORIGIN; \
    [ -n "$VITE_MARKETING_CONTACT_EMAIL" ] || unset VITE_MARKETING_CONTACT_EMAIL; \
    [ -n "$VITE_SENTRY_ENVIRONMENT" ] || unset VITE_SENTRY_ENVIRONMENT; \
    bunx turbo run build --filter=@studafy/web

FROM nginx:1.30-alpine@sha256:caf4e1e032a20f9c3c5e28fc7f25ffd768ad8677b4975c54193075997b3a97e3 AS runtime

# The pinned nginx:1.30-alpine image doesn't get rebuilt every time an Alpine security advisory
# lands, so `apk upgrade` pulls in whatever patched package versions the 3.x branch it's built
# from already has published — this is what closed CVE-2026-31789 (OpenSSL libcrypto3/libssl3
# heap overflow) in trivy's scan of an unpatched build of this image.
# Set to the release label by scripts/deploy/release.sh, so this layer is rebuilt every release
# instead of coming from the Fly builder's cache with older packages.
ARG APK_REFRESH
RUN apk upgrade --no-cache

RUN addgroup -g 10001 -S app \
    && adduser -u 10001 -S -D -H -G app app \
    # The stock image's nginx.conf starts with `user nginx;`, which only has an effect when the
    # master process itself starts as root and drops privilege to it — this image never runs as
    # root at all (see USER below), so the directive is dead weight that only produces a startup
    # warning ("the 'user' directive makes sense only if the master process runs with super-user
    # privilege") if left in place.
    && sed -i '/^user /d' /etc/nginx/nginx.conf \
    # The master process can't write to the compiled-in default pidfile path (/run/nginx.pid) as
    # a non-root user, so this points the existing `pid` directive's value at /tmp instead — not a
    # `-g "pid ...;"` override on the CMD line, which nginx rejects as a duplicate directive
    # against the one already declared here.
    && sed -i 's#^pid .*;#pid /tmp/nginx.pid;#' /etc/nginx/nginx.conf \
    && mkdir -p /tmp/client_temp \
    && chown -R app:app /tmp/client_temp /var/cache/nginx

COPY infra/docker/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY infra/docker/web/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build --chown=app:app /app/apps/web/dist /usr/share/nginx/html

USER app

EXPOSE 8080

# wget is present via BusyBox on nginx's alpine base — no extra package needed for the probe.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
