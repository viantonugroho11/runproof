# The ai-self-test MCP server itself, for agents that run inside Docker.
#
# Build (from the repo root):
#   docker build -f docker/mcp-server/Dockerfile -t ai-self-test-mcp:latest .
#
# Run as an MCP stdio server (the client spawns this):
#   docker run -i --rm -v "$PWD:$PWD" -w "$PWD" \
#     -v /var/run/docker.sock:/var/run/docker.sock \
#     --add-host host.docker.internal:host-gateway \
#     ai-self-test-mcp:latest
#
# - Mount the workspace at the SAME absolute path as on the host so paths agree
#   on both sides (no AI_SELF_TEST_HOST_PATH_MAP needed).
# - The docker.sock mount is optional; it enables runtime=docker (sibling containers).
#
# See docs/docker.md for the full matrix (agent in Docker, MCP in Docker, both).
FROM node:22-bookworm AS build
WORKDIR /src
RUN corepack enable && corepack prepare pnpm@9.0.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/evidence/package.json packages/evidence/
COPY apps/mcp-server/package.json apps/mcp-server/
COPY apps/cli/package.json apps/cli/
RUN pnpm install --frozen-lockfile
COPY packages packages
COPY apps apps
RUN pnpm build \
 && pnpm --filter @ai-self-test/cli deploy --prod /out

FROM node:22-bookworm-slim
ARG GO_VERSION=1.23.4
ARG DOCKER_CLI=1
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git python3 build-essential procps gnupg \
    && if [ "$DOCKER_CLI" = "1" ]; then \
         install -m 0755 -d /etc/apt/keyrings \
         && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
         && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" > /etc/apt/sources.list.d/docker.list \
         && apt-get update && apt-get install -y --no-install-recommends docker-ce-cli docker-compose-plugin; \
       fi \
    && rm -rf /var/lib/apt/lists/*
RUN arch="$(dpkg --print-architecture)" \
    && curl -fsSL "https://go.dev/dl/go${GO_VERSION}.linux-${arch}.tar.gz" | tar -C /usr/local -xz
ENV PATH=/usr/local/go/bin:$PATH
RUN corepack enable && corepack prepare pnpm@9.0.0 --activate

COPY --from=build /out /opt/ai-self-test
# Chromium + its system libraries for browser_run.
RUN cd /opt/ai-self-test && npx --yes playwright@$(node -p "require('playwright/package.json').version") install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/*
RUN ln -s /opt/ai-self-test/dist/index.js /usr/local/bin/ai-self-test && chmod +x /opt/ai-self-test/dist/index.js

ENV AI_SELF_TEST_RUNTIME=process \
    PLAYWRIGHT_BROWSERS_PATH=/root/.cache/ms-playwright
ENTRYPOINT ["ai-self-test"]
CMD ["mcp"]
