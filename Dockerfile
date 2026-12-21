# The Eidos loop as a container, for a cloud runner instead of this PC. Not used yet; see launch/RUNNER.md.
# Holds no keys: mount them read-only at /eidos/keys, and pass VERCEL_TOKEN for the hourly site deploy.
#   docker build -t eidos-loop .
#   docker run -d --restart unless-stopped -v /path/to/keys:/eidos/keys:ro -v eidos-data:/eidos/data \
#     -e EIDOS_CLUSTER=devnet -e VERCEL_TOKEN=... eidos-loop
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates git build-essential && rm -rf /var/lib/apt/lists/*
ENV ELAN_HOME=/opt/elan CARGO_HOME=/opt/cargo RUSTUP_HOME=/opt/rustup PATH=/opt/elan/bin:/opt/cargo/bin:$PATH
RUN curl -sSfL https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh | sh -s -- -y --default-toolchain none --no-modify-path \
 && curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --no-modify-path
WORKDIR /eidos
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && npm install -g vercel@latest --ignore-scripts
COPY . .
# the Lean proofs and reference executable, and the differential tester the loop runs each generation
RUN cd proofs && lake build && lake build eidosref && cd .. && cargo build --release -p calm-difftest
RUN useradd -m eidos && chown -R eidos /eidos
USER eidos
CMD ["node", "loop/run.mjs"]
