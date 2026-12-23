#!/usr/bin/env bash
# Build only. Cloudflare Pages publishes rust-worker/target/pages on success.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/rust-worker"

for tool in node npm; do
    command -v "$tool" >/dev/null || { echo "Missing $tool. Set NODE_VERSION=22.22.0 in Pages." >&2; exit 1; }
done
node -e '
    const [major, minor] = process.versions.node.split(".").map(Number);
    if (major < 22 || (major === 22 && minor < 22)) {
        console.error("Use Node.js 22.22.0 or newer; found " + process.version);
        process.exit(1);
    }
'

target=wasm32-unknown-unknown
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
if ! command -v rustup >/dev/null; then
    echo "Installing rustup from the official Rust distribution..."
    installer=$(mktemp)
    trap 'rm -f "$installer"' EXIT
    curl --proto '=https' --tlsv1.2 --retry 3 --connect-timeout 20 -fsSL https://sh.rustup.rs -o "$installer"
    sh "$installer" -y --no-modify-path --profile minimal --default-toolchain none
fi

# Reuse cached stable installations without updating the compiler on every push.
export RUSTUP_TOOLCHAIN=stable
if ! rustup run stable rustc --version >/dev/null 2>&1; then
    rustup toolchain install stable --profile minimal --no-self-update
fi
rustup target add "$target"
node --version
rustc --version
cargo --version

echo "Installing locked dependencies and testing the API..."
# The Pages build and contract tests only need wasm-pack, not Wrangler.
# Look in the same order as npm run: project binaries first, then PATH.
export PATH="$PWD/node_modules/.bin:$PATH"
pack_version=$(node -p "require('./package-lock.json').packages['node_modules/wasm-pack'].version")
if [[ "$(wasm-pack --version 2>/dev/null || true)" == "wasm-pack $pack_version" ]]; then
    echo "Using installed wasm-pack $pack_version"
else
    npm ci --no-audit --no-fund
fi
cargo test --locked
node --test tests/bindings.mjs
node --experimental-sqlite tests/contract.mjs --legacy

echo "Building the Pages advanced-mode Worker..."
npm run pages:build
node --experimental-sqlite tests/contract.mjs

out=target/pages
for asset in index.html admin.html resources/index.html resources.md assets/neu.css \
             _routes.json _worker.js/index.js _worker.js/bindings.mjs \
             _worker.js/pkg/blog.js _worker.js/pkg/blog_bg.wasm; do
    [[ -s "$out/$asset" ]] || { echo "Missing Pages asset: $asset" >&2; exit 1; }
done
echo "Build verified: rust-worker/target/pages"
