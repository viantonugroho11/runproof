# Build: docker build -t runproof-sandbox:latest docker/sandbox
# Image for the MCP server's docker runtime (sandbox_create runtime: "docker").
# The container runs read-only with all capabilities dropped; HOME=/tmp (tmpfs)
# and package-manager caches are mounted under /cache by the runtime.
FROM node:22-bookworm-slim

ARG GO_VERSION=1.23.4

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git python3 python3-pip python3-venv build-essential procps \
    && rm -rf /var/lib/apt/lists/*

# Go toolchain so Go projects can be tested inside the sandbox too.
RUN arch="$(dpkg --print-architecture)" \
    && curl -fsSL "https://go.dev/dl/go${GO_VERSION}.linux-${arch}.tar.gz" | tar -C /usr/local -xz
ENV PATH=/usr/local/go/bin:$PATH

RUN corepack enable && corepack prepare pnpm@9.0.0 --activate

RUN useradd -ms /bin/bash sandbox && mkdir -p /workspace /cache && chown sandbox:sandbox /workspace /cache
USER sandbox
WORKDIR /workspace
ENV HOME=/tmp

# Playwright browsers are installed on demand (browser_install) to keep the image small.
CMD ["/bin/bash"]
