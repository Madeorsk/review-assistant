#!/usr/bin/env bash
# Usage: scripts/release.sh <version>
# Bumps the plugin version on main, commits and tags it v<version>, then writes the release assets to dist/release:
# the plugin zip and a marketplace.json pointing to it. Nothing is pushed or published.
set -euo pipefail

fail() { echo "release: $*" >&2; exit 1; }

version=${1:-}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "usage: scripts/release.sh <major.minor.patch>"
tag=v$version
repo_url=${RELEASE_REPO_URL:-https://code.zeptotech.net/Madeorsk/review-assistant}

cd "$(git rev-parse --show-toplevel)"
[[ $(git branch --show-current) == main ]] || fail "run it on main"
[[ -z $(git status --porcelain) ]] || fail "working tree not clean"
! git rev-parse -q --verify "refs/tags/$tag" >/dev/null || fail "tag $tag already exists"

pnpm install --frozen-lockfile
# The mod's `claude-code` types only exist once a Claude Code session has loaded it, so it is not typechecked here.
pnpm -r --filter '!@review-assistant/mod' typecheck
pnpm -r --filter '!@review-assistant/mod' test --testTimeout=30000

node -e '
  const fs = require("node:fs")
  const file = "packages/mod/plugin/.claude-plugin/plugin.json"
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"))
  manifest.version = process.argv[1]
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n")
' "$version"

pnpm build
pnpm --filter @review-assistant/mod test

git commit -qam "Release $tag"
git tag -a "$tag" -m "Review Assistant $tag"

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
plugin=packages/mod/plugin
mkdir -p "$stage/.claude-plugin" "$stage/hooks"
cp "$plugin/.claude-plugin/plugin.json" "$stage/.claude-plugin/"
cp "$plugin/hooks/hooks.json" "$plugin/hooks/register.js" "$stage/hooks/"
cp -r "$plugin/server" "$plugin/types" "$stage/"
claude plugin validate "$stage"

out=dist/release
zip_name=review-assistant-$tag.zip
rm -rf "$out"
mkdir -p "$out"
(cd "$stage" && zip -qr - .) > "$out/$zip_name"
sha256=$(sha256sum "$out/$zip_name" | cut -d ' ' -f 1)

node -e '
  const fs = require("node:fs")
  const [from, to, url, sha256] = process.argv.slice(1)
  const marketplace = JSON.parse(fs.readFileSync(from, "utf8"))
  for (const entry of marketplace.plugins) entry.source = { source: "archive", url, sha256 }
  fs.writeFileSync(to, JSON.stringify(marketplace, null, 2) + "\n")
' .claude-plugin/marketplace.json "$out/marketplace.json" "$repo_url/releases/download/$tag/$zip_name" "$sha256"
claude plugin validate "$out/marketplace.json"

echo "Released $tag into $out. Push it with:"
echo "  git push --atomic origin main $tag"
