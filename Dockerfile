# Tusk's Vault as a container image.
#
# One image, built from this checkout, for anywhere a container runs: Docker
# on the desktop, a home server, or a cloud service that scales to zero. It
# runs the same code the same way as `npm start` does on a desktop install.
# Every difference is an environment variable set below or at `docker run`,
# never a separate code path. The guide is docs/getting-started/installation.md.
#
#   docker build -t tusks-vault .
#   docker run --rm -p 127.0.0.1:3000:8080 \
#     -v tusks-vault-config:/srv/config -v tusks-vault-lore:/srv/Tusks-Lore tusks-vault
#
# Vault has no sign-in, so publish the port to this computer only (the
# 127.0.0.1: above) or to a private network you control, never to the internet.
#
# Nothing personal is baked in. .dockerignore keeps .env.local, settings.json,
# the key store, the lore folder and the model cache out of the build context.
# Keys and the Discord token come in as environment variables at run time.

# The base image, by digest: Node 24.24.0 (LTS) on Debian bookworm. A tag alone moves
# whenever Docker Hub republishes it, so two builds of one commit could run a
# different Node; the digest never moves. Tusk's Tomes pins the same digest
# (its docker/image/Dockerfile), so both apps run the same Node. To move it,
# change both together and run the behaviour check against the new image.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

FROM ${NODE_IMAGE} AS build
WORKDIR /app
# Native modules (the PDF canvas, the embedding runtime) ship prebuilt for
# linux-x64 glibc, so no compiler is needed. A full `npm ci`, dev
# dependencies included, because `npm start` runs through tsx and a desktop
# install has them too.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# The local embedding model (about 25 MB). Fetched at build time by booting
# the real server once and waiting for its own warm-up to report the model
# ready, so a container that starts from nothing answers its first question
# without a download, and a build that cannot boot fails here. Only server.ts
# is named, so this survives code moving between folders. The boot is
# sandboxed: throwaway config, settings and lore folder, and NODE_ENV=test so
# the loader's ./Lore migration stays off. Nothing from it is kept. PREFETCH_MODELS=0
# skips it for a build machine with no route to the model host; the app then
# fetches the model on first use, the same as a desktop install.
ARG PREFETCH_MODELS=1
RUN if [ "$PREFETCH_MODELS" = "1" ]; then \
      mkdir -p /tmp/warm/config /tmp/warm/lore; \
      NODE_ENV=test HOST=127.0.0.1 PORT=3999 TUSKS_VAULT_OPEN_BROWSER=0 \
      TUSKS_VAULT_CONFIG_DIR=/tmp/warm/config TUSKS_VAULT_SETTINGS_PATH=/tmp/warm/settings.json \
      TUSKS_VAULT_LORE_PATH=/tmp/warm/lore DISCORD_TOKEN= \
        node node_modules/tsx/dist/cli.mjs server.ts > /tmp/warm.log 2>&1 & pid=$!; \
      for i in $(seq 1 300); do grep -q "\[embeddings\] Model ready" /tmp/warm.log && break; sleep 1; done; \
      kill $pid; wait $pid 2>/dev/null; \
      grep -q "\[embeddings\] Model ready" /tmp/warm.log || { cat /tmp/warm.log; exit 1; }; \
      rm -rf /tmp/warm /tmp/warm.log /app/.port-runtime; \
    fi

FROM ${NODE_IMAGE}
# The app and its lore folder side by side: the folder mounted at
# /srv/Tusks-Lore is the lore folder the user picked (compose LORE_DIR, set by
# the Choose Folders launcher). On first boot it is recorded once in
# settings.json as the chosen folder, the way an older desktop install's
# ../Tusks-Lore is (server/platform/paths.ts). No lore-path override is set on purpose. One would outrank
# the lore source in settings (an Obsidian vault included), and the container
# would then answer from different lore than the desktop with the same
# settings. Only where state is KEPT moves: keys, caches and settings.json go
# to /srv/config so they outlive the container.
WORKDIR /srv/Tusks-Vault
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    TUSKS_VAULT_OPEN_BROWSER=0 \
    TUSKS_VAULT_CONFIG_DIR=/srv/config \
    TUSKS_VAULT_SETTINGS_PATH=/srv/config/settings.json
# The app writes beside itself (.port-runtime, the model cache, .env.local when
# the Discord token is set from the dashboard), so its folder belongs to the
# user it runs as. Never root.
COPY --from=build --chown=node:node /app /srv/Tusks-Vault
RUN mkdir -p /srv/config /srv/Tusks-Lore \
 && chown node:node /srv/Tusks-Vault /srv/config /srv/Tusks-Lore
# Claude Code is NOT in the image (Anthropic's terms forbid shipping it, and a
# login must never be baked in). `vault-fetch` downloads the pinned, tested
# version from its publisher into the user's own volume when they sign in, and
# the login lives there too, so it outlasts a rebuild. Tusk's Tomes' image
# pins the same version: move both together.
ARG CLAUDE_CODE_VERSION=2.1.330
COPY scripts/vault-fetch.sh /usr/local/bin/vault-fetch
RUN chmod 755 /usr/local/bin/vault-fetch \
 && mkdir -p /srv/home \
 && chown node:node /srv/home
# HOME is the volume where the user's own Claude Code and login live (the CLI
# finds ~/.claude there). Its bin/ is first on PATH, where Vault looks for
# `claude`. DISABLE_AUTOUPDATER keeps it on the tested version.
# TUSKS_CLI_FETCH makes Settings' "Sign in to Claude Code" run vault-fetch,
# which downloads Claude Code on first sign-in.
ENV HOME=/srv/home \
    VAULT_CLAUDE_CODE_VERSION=${CLAUDE_CODE_VERSION} \
    DISABLE_AUTOUPDATER=1 \
    TUSKS_CLI_FETCH=vault-fetch
ENV PATH=${HOME}/.vault-cli/bin:${PATH}
USER node
VOLUME ["/srv/config", "/srv/Tusks-Lore", "/srv/home"]
EXPOSE 8080
# Same entry point as `npm start` (tsx server.ts), called directly so signals
# reach the server and it shuts down cleanly when the container stops.
CMD ["node", "node_modules/tsx/dist/cli.mjs", "server.ts"]
