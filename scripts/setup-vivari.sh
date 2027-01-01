#!/bin/sh
# Builds .vivari/: the files VivariRuntime needs on your origin. Serve with COOP/COEP headers.
set -e
mkdir -p .vivari/src && cd .vivari
[ -f package.json ] || echo '{"private":true}' > package.json
npm i --silent --ignore-scripts @vivari/core@1.14.2
ASSET_DIR=node_modules/@vivari/core/dist/assets
SW_SOURCE="$ASSET_DIR/sw.js"
if [ ! -f "$SW_SOURCE" ]; then
  echo "Vivari setup failed: expected service worker at $SW_SOURCE" >&2
  exit 1
fi
mkdir -p assets
cp -R "$ASSET_DIR/." assets/
cp "$SW_SOURCE" ./sw.js
# ide/serve.py resolves this canonical worker first, so instrument it before mirroring.
node ../scripts/patch-vivari-preview.mjs ./sw.js
curl -fsSL https://codeload.github.com/maitrungduc1410/vivari/tar.gz/5c3fd771b101eca9796dd4f4fc39a8166393ea41 | tar xz -C src --strip-components=1
(cd src && node scripts/vendor-npm.mjs)
mkdir -p vendor && cp src/packages/studio/public/vendor/npm-pack.bin vendor/
mkdir -p preview
cp -f sw.js preview/sw.js
cp -f src/packages/studio/public/__vv-bridge.html preview/
printf 'Vivari preview assets ready: %s and %s\n' "$(pwd)/preview/sw.js" "$(pwd)/preview/__vv-bridge.html"
