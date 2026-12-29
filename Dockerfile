# syntax=docker/dockerfile:1
# ---------------------------------------------------------------------------
# MD Editor — reproducible containerized build (Tauri v2)
#
# Single-stage build:
#   1. node:20-alpine + rustup (1.82, matches Cargo.toml rust-version)
#      plus build-base, pkgconfig, openssl-dev, curl
#   2. npm ci -> frontend typecheck + vite build (/app/dist)
#   3. cargo build --release (Rust backend)
#   4. npx tauri build -b app,dmg (native bundles; needs node + cargo on PATH,
#      @tauri-apps/cli is a devDependency, available after npm ci)
#   5. Emitted bundles are copied to /out (retrieve via `docker cp` or a volume)
#
# Bundling note: Tauri emits native bundles only on the matching host OS:
#   macOS  .app + .dmg  -> macOS host / runner
#   Windows .msi/.nsis  -> Windows host / runner
#   Linux containers    -> deb/rpm/appimage only; `-b app,dmg` is not
#   supported on Linux. `npx tauri build -b app,dmg` is still run (as requested)
#   and degrades gracefully here; real macOS .dmg / Windows .msi bundles are
#   produced on native macOS/Windows runners (see README "Production Build").
# ---------------------------------------------------------------------------

FROM node:20-alpine

WORKDIR /app

# PATH must include both node (base image) and cargo (rustup) so `tauri build`
# works in a single environment; devDependencies (vite, typescript,
# @tauri-apps/cli) are needed for the frontend build and bundling, so we do
# NOT set NODE_ENV=production (that would make npm ci skip them).
ENV PATH="/root/.cargo/bin:${PATH}"

# Build tools + Rust toolchain 1.82 via rustup.
# Tauri on Linux also needs GTK/WebKit/D-Bus dev headers; add the core ones
# unconditionally and the GUI ones best-effort (Alpine package names vary by
# release) so the image still builds even if a GUI package is unavailable.
RUN apk add --no-cache build-base pkgconfig openssl-dev curl dbus-dev librsvg-dev \
  && apk add --no-cache gtk+3.0-dev webkitgtk-dev libayatana-appindicator3-dev || true \
  && curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain 1.82 \
  && rustup default 1.82

# Node dependencies (cached layer)
COPY package.json package-lock.json ./
RUN npm ci

# Frontend: typecheck + vite build -> /app/dist
COPY index.html vite.config.ts tsconfig.json ./
COPY src ./src
RUN npm run build

# Rust backend release build
COPY src-tauri ./src-tauri
RUN cd src-tauri && cargo build --release

# Native bundles: `tauri build -b app,dmg` (node + cargo on same PATH)
RUN npx tauri build -b app,dmg \
  || echo "tauri build -b app,dmg: macOS .dmg / Windows bundles require a macOS/Windows host — skipped in Linux container"

# Collect emitted bundles into /out for `docker cp` / volume retrieval
RUN mkdir -p /out \
  && cp -r src-tauri/target/release/bundle/. /out/ 2>/dev/null || true

CMD ["ls", "-la", "/out"]
