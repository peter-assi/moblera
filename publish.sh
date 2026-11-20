#!/bin/bash
# Publishes the planner to here.now, updating the site recorded in here-now.json.
set -euo pipefail
cd "$(dirname "$0")"

KEY=$(jq -r .apiKey here-now.json)
SLUG=$(jq -r .slug here-now.json)
shopt -s nullglob
FILES=(index.html style.css app.js furniture.js plans/index.js plans/*/plan.{js,png,jpg,jpeg,webp,svg})

# Browsers cache the scripts and stylesheet for an hour, so the published
# index.html references them with a fresh version stamp on every publish.
BUILD=$(mktemp -d)
trap 'rm -rf "$BUILD"' EXIT
for f in "${FILES[@]}"; do mkdir -p "$BUILD/$(dirname "$f")"; cp "$f" "$BUILD/$f"; done
sed -E -i '' "s/(href|src)=\"([^\"]+\.(css|js))\"/\1=\"\2?v=$(date +%s)\"/g" "$BUILD/index.html"
cd "$BUILD"

manifest=$(for f in "${FILES[@]}"; do
  printf '{"path":"%s","size":%s,"contentType":"%s"}\n' "$f" "$(stat -f%z "$f")" "$(file -b --mime-type "$f")"
done | jq -s '{files: .}')

resp=$(curl -sS --fail-with-body -X PUT "https://here.now/api/v1/publish/$SLUG" \
  -H "Authorization: Bearer $KEY" -H "content-type: application/json" -H "X-HereNow-Client: opencode" \
  -d "$manifest")

echo "$resp" | jq -r '.upload.uploads[] | [.path, .url, .headers["Content-Type"]] | @tsv' |
while IFS=$'\t' read -r path url type; do
  curl -sS --fail -o /dev/null -X PUT -H "Content-Type: $type" --data-binary "@$path" "$url"
  echo "uploaded $path"
done

curl -sS --fail-with-body -X POST "$(echo "$resp" | jq -r .upload.finalizeUrl)" \
  -H "Authorization: Bearer $KEY" -H "content-type: application/json" -H "X-HereNow-Client: opencode" \
  -d "{\"versionId\":\"$(echo "$resp" | jq -r .upload.versionId)\"}" | jq -r '.primaryUrl // .siteUrl // .'
