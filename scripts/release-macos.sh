#!/usr/bin/env bash
# Builds, signs, notarizes and uploads the macOS release from this Mac.
#
# GitHub Actions builds Windows and Linux. macOS is released locally with the
# Developer ID certificate of the login keychain, so the certificate never
# leaves this machine. See docs/desktop-release.md.
#
# Usage:
#   bun run release:macos                  release v<package.json version>, both architectures
#   bun run release:macos --tag v1.2.3     release another tag (HEAD must be at it)
#   bun run release:macos --arch arm64     only Apple Silicon (arm64, x64 or all)
#   bun run release:macos --no-upload      test build: no git checks, no GitHub upload
#
# Configuration, from the environment or from .env.release.local (git-ignored):
#   GOJS_NOTARY_PROFILE     notarytool keychain profile (default: gojs), saved once with
#                           `xcrun notarytool store-credentials`; any profile of the team works
#   APPLE_SIGNING_IDENTITY  optional, defaults to the only "Developer ID Application" identity in the keychain

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT/src-tauri/target/release-assets"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gojs-release.XXXXXX")"
MOUNT_DIR="$WORK_DIR/mount"
mounted=false
cd "$ROOT"

cleanup() {
  if $mounted && ! hdiutil detach "$MOUNT_DIR" -force -quiet; then
    printf '⚠ Could not detach %s; remove %s by hand.\n' "$MOUNT_DIR" "$WORK_DIR" >&2
    return
  fi
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

die() {
  printf '\n✗ %s\n' "$*" >&2
  exit 1
}

step() {
  printf '\n▶ %s\n' "$*"
}

usage() {
  sed -n '2,/^$/s/^# \{0,1\}//p' "$0"
}

# --- Options -----------------------------------------------------------------

tag=""
arch="all"
upload=true

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tag | --arch)
      [[ $# -ge 2 ]] || die "$1 needs a value"
      if [[ "$1" == --tag ]]; then tag="$2"; else arch="$2"; fi
      shift 2
      ;;
    --no-upload)
      upload=false
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *) die "Unknown option: $1 (see --help)" ;;
  esac
done

[[ "$(uname -s)" == Darwin ]] || die "macOS releases can only be built on macOS."

case "$arch" in
  all) archs="arm64 x64" ;;
  arm64 | x64) archs="$arch" ;;
  *) die "--arch must be arm64, x64 or all (received: $arch)" ;;
esac

if [[ -f .env.release.local ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env.release.local
  set +a
fi

# --- Version and tag ---------------------------------------------------------

if [[ -z "$tag" ]]; then
  tag="v$(node -p 'JSON.parse(require("fs").readFileSync("package.json", "utf8")).version')"
fi
tag_pattern='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
[[ "$tag" =~ $tag_pattern ]] || die "Release tag must match vX.Y.Z exactly (received: $tag)"
version="${tag#v}"

node scripts/set-version.mjs --check "$version"

if $upload; then
  command -v gh >/dev/null || die "The GitHub CLI (gh) is needed to upload the release."
  [[ -z "$(git status --porcelain)" ]] ||
    die "The working tree has uncommitted or untracked changes. Releases are built from a clean checkout of $tag."

  tag_commit="$(git rev-parse --verify --quiet "refs/tags/$tag^{commit}")" ||
    die "Tag $tag does not exist locally. Create and push it first."
  [[ "$(git rev-parse HEAD)" == "$tag_commit" ]] ||
    die "HEAD is not at $tag. Check it out first: git switch --detach $tag"

  remote_commit="$(
    git ls-remote --tags origin "refs/tags/$tag" "refs/tags/$tag^{}" |
      awk -v ref="refs/tags/$tag" '$2 == ref { plain = $1 } $2 == ref "^{}" { peeled = $1 } END { print (peeled != "" ? peeled : plain) }'
  )"
  [[ -n "$remote_commit" ]] || die "Tag $tag is not on origin yet. Push it first: git push origin $tag"
  [[ "$remote_commit" == "$tag_commit" ]] || die "Tag $tag points to a different commit on origin."
fi

# --- Signing identity --------------------------------------------------------

identity="${APPLE_SIGNING_IDENTITY:-}"
if [[ -z "$identity" ]]; then
  identity="$(
    security find-identity -v -p codesigning |
      sed -n 's/.*"\(Developer ID Application: .*\)"$/\1/p' |
      sort -u
  )"
  [[ -n "$identity" ]] || die "No Developer ID Application certificate found in the keychain."
  [[ "$identity" != *$'\n'* ]] ||
    die "Several Developer ID Application certificates found; choose one with APPLE_SIGNING_IDENTITY."
fi
[[ "$identity" != "-" ]] || die "Releases need a Developer ID, not an ad-hoc signature."
[[ "$(security find-identity -v -p codesigning)" == *"$identity"* ]] ||
  die "The signing identity \"$identity\" is not a valid identity in the keychain."

# Tauri only signs, with the keychain identity: it cannot notarize with a
# keychain profile, so this script does. Never let it import a certificate or
# use other Apple credentials it may find in the environment.
unset APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID \
  APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH
export APPLE_SIGNING_IDENTITY="$identity"

# --- Notarization ------------------------------------------------------------

notary_profile="${GOJS_NOTARY_PROFILE:-gojs}"
notarize=false
if xcrun notarytool history --keychain-profile "$notary_profile" >/dev/null 2>&1; then
  notarize=true
elif $upload; then
  die "notarytool has no valid credentials in the keychain profile \"$notary_profile\" (GOJS_NOTARY_PROFILE): Gatekeeper would block the downloaded app. See docs/desktop-release.md."
else
  printf '⚠ No valid notarytool profile "%s": the build is signed but not notarized.\n' "$notary_profile"
fi

# attach <image> [hdiutil attach options...]
attach() {
  local image="$1"
  shift
  mkdir -p "$MOUNT_DIR"
  hdiutil attach "$image" "$@" -noautoopen -noverify -mountpoint "$MOUNT_DIR" -quiet
  mounted=true
}

detach() {
  hdiutil detach "$MOUNT_DIR" -quiet || hdiutil detach "$MOUNT_DIR" -force -quiet
  mounted=false
}

# Submits a .zip or a .dmg and waits for Apple's verdict.
notarize() {
  local file="$1" id result status attempt=1
  id="$(xcrun notarytool submit "$file" --keychain-profile "$notary_profile" --output-format json |
    plutil -extract id raw -o - -)"
  printf 'Submission %s (%s)\n' "$id" "$(basename "$file")"
  # `wait` can drop on a flaky network while Apple keeps going: follow it again.
  while :; do
    result="$(xcrun notarytool wait "$id" --keychain-profile "$notary_profile" --output-format json 2>/dev/null || true)"
    status="$(plutil -extract status raw -o - - <<<"$result" 2>/dev/null || true)"
    [[ -z "$status" ]] || break
    ((attempt < 5)) ||
      die "Lost track of submission $id. Check it with: xcrun notarytool info $id --keychain-profile $notary_profile"
    attempt=$((attempt + 1))
    sleep 15
  done
  if [[ "$status" != Accepted ]]; then
    xcrun notarytool log "$id" --keychain-profile "$notary_profile" >&2 || true
    die "Apple did not accept $(basename "$file") (status: $status)."
  fi
}

# Sets the Finder background of the mounted image and waits until Finder has
# saved it to .DS_Store.
set_dmg_background() {
  local picture="$1" attempt
  local set_background='on run argv
	tell application "Finder"
		set theDisk to item (POSIX file (item 1 of argv) as alias)
		open theDisk
		set background picture of icon view options of container window of theDisk to (POSIX file (item 2 of argv) as alias)
		close container window of theDisk
	end tell
end run'
  local resize_window='on run argv
	tell application "Finder"
		set theDisk to item (POSIX file (item 1 of argv) as alias)
		open theDisk
		set theWindow to container window of theDisk
		set theBounds to bounds of theWindow
		set bounds of theWindow to {item 1 of theBounds, item 2 of theBounds, (item 3 of theBounds) - 10, (item 4 of theBounds) - 10}
		delay 0.5
		set bounds of theWindow to theBounds
		close theWindow
	end tell
end run'

  # Finder can take a moment to see a freshly attached volume.
  for attempt in 1 2 3 4 5; do
    osascript -e "$set_background" "$MOUNT_DIR" "$picture" >/dev/null && break
    ((attempt < 5)) ||
      die "Finder could not lay out the .dmg. Allow your terminal to control Finder in System Settings > Privacy & Security > Automation."
    sleep 2
  done

  # Finder saves .DS_Store on its own schedule, and the first save can still
  # miss the background (about 7 s in tests). Changing the window makes it save
  # again: resize it and back until the background alias, which names the
  # picture's file, is there.
  for attempt in $(seq 30); do
    osascript -e "$resize_window" "$MOUNT_DIR" >/dev/null || true
    sleep 1
    LC_ALL=C grep -qF "$(basename "$picture")" "$MOUNT_DIR/.DS_Store" 2>/dev/null && return
  done
  die "Finder did not save the background of the .dmg."
}

# Tauri's .dmg script parks the image's hidden files (.background,
# .VolumeIcon.icns) to the right of the window, and Finder shows a scroll bar
# for them when hidden files are visible. The image ships none instead: the
# background picture is read from inside the app (bundle > macOS > files in
# tauri.conf.json) and the volume keeps the generic disk icon.
#
# Tauri also builds the .dmg before this script notarizes the .app: with
# notarization, staple the ticket to the copy inside the image as well, so the
# app opens offline once dragged to /Applications. Then rebuild and re-sign it.
finish_dmg() {
  local dmg="$1" app_name="$2" format rw="$WORK_DIR/rw.dmg"
  local background="$MOUNT_DIR/$app_name/Contents/Resources/dmg-background.tiff"
  format="$(hdiutil imageinfo "$dmg" 2>/dev/null | awk '/^Format:/ && !found { print $2; found = 1 }')"
  [[ -n "$format" ]] || die "Cannot read the image format of $(basename "$dmg")."

  rm -f "$rw"
  hdiutil convert "$dmg" -format UDRW -o "$rw" -quiet
  # Visible to Finder (no -nobrowse): Finder writes the window layout.
  attach "$rw" -readwrite
  [[ -f "$background" ]] || die "$app_name has no Contents/Resources/dmg-background.tiff (bundle > macOS > files)."

  rm -f "$MOUNT_DIR/.VolumeIcon.icns"
  SetFile -a c "$MOUNT_DIR"
  set_dmg_background "$background"
  if $notarize; then
    xcrun stapler staple "$MOUNT_DIR/$app_name"
  fi
  # Written by fseventsd while the image is mounted read-write.
  rm -rf "$MOUNT_DIR/.fseventsd"
  detach

  rm -f "$dmg"
  if [[ "$format" == UDZO ]]; then
    hdiutil convert "$rw" -format UDZO -imagekey zlib-level=9 -o "$dmg" -quiet
  else
    hdiutil convert "$rw" -format "$format" -o "$dmg" -quiet
  fi
  rm -f "$rw"

  local extra
  attach "$dmg" -readonly -nobrowse
  extra="$(find "$MOUNT_DIR" -mindepth 1 -maxdepth 1 ! -name .DS_Store ! -name Applications ! -name "$app_name" -exec basename {} \;)"
  detach
  [[ -z "$extra" ]] || die "Unexpected files in the .dmg, which Finder would lay out: $(tr '\n' ' ' <<<"$extra")"

  codesign --force --sign "$identity" --timestamp "$dmg"
}

verify_bundle() {
  local app="$1" dmg="$2"
  local node_binary="$app/Contents/Resources/runtime/bin/node"

  codesign --verify --deep --strict --verbose=2 "$app"
  codesign --verify --strict --verbose=2 "$node_binary"
  codesign --verify --verbose=2 "$dmg"

  # Captured first: with pipefail, `grep -q` closing the pipe early would make
  # the pipeline fail even on a match.
  local signature entitlements
  signature="$(codesign --display --verbose=2 "$app" 2>&1)"
  [[ "$signature" == *$'\nAuthority=Developer ID Application: '* ]] ||
    die "$(basename "$app") is not signed with a Developer ID."
  entitlements="$(codesign --display --entitlements - --xml "$node_binary" 2>/dev/null)"
  [[ "$entitlements" != *get-task-allow* ]] ||
    die "The bundled Node.js binary still requests get-task-allow."

  if $notarize; then
    spctl --assess --type execute --verbose=2 "$app"
    xcrun stapler validate "$app"
    spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
    xcrun stapler validate "$dmg"

    attach "$dmg" -readonly -nobrowse
    codesign --verify --deep --strict "$MOUNT_DIR/$(basename "$app")"
    xcrun stapler validate "$MOUNT_DIR/$(basename "$app")"
    detach
  fi
}

# --- Build -------------------------------------------------------------------

printf 'Release:   %s\n' "$tag"
printf 'Targets:   %s\n' "$archs"
printf 'Identity:  %s\n' "$identity"
if $notarize; then printf 'Notarize:  yes, profile %s\n' "$notary_profile"; else printf 'Notarize:  no\n'; fi
printf 'Upload:    %s\n' "$upload"

# Finder addresses disks by name, as Tauri's .dmg script does: with an older
# image of the app still mounted, the layout would go to the wrong volume.
volume_name="$(node -p 'JSON.parse(require("fs").readFileSync("src-tauri/tauri.conf.json", "utf8")).productName')"
[[ ! -e "/Volumes/$volume_name" ]] || die "Eject the mounted $volume_name volume first."

step "Installing frontend dependencies"
bun install --frozen-lockfile

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

for target_arch in $archs; do
  case "$target_arch" in
    arm64) rust_target=aarch64-apple-darwin ;;
    x64) rust_target=x86_64-apple-darwin ;;
  esac
  asset_name="GoJS-macOS-$target_arch"
  bundle_dir="src-tauri/target/$rust_target/release/bundle"

  step "$asset_name: Node.js runtime and Rust target"
  rustup target add "$rust_target"
  NODE_PLATFORM=darwin NODE_ARCH="$target_arch" bun run node:fetch

  step "$asset_name: build and sign"
  # No stale bundles from an earlier version end up in the release.
  rm -rf "$bundle_dir"
  bun run tauri build --ci --target "$rust_target" --bundles app,dmg -- --locked

  app="$(find "$bundle_dir/macos" -maxdepth 1 -name '*.app' -print -quit)"
  dmg="$(find "$bundle_dir/dmg" -maxdepth 1 -name '*.dmg' -print -quit)"
  [[ -n "$app" && -n "$dmg" ]] || die "Tauri did not produce the .app and the .dmg for $rust_target."

  if $notarize; then
    step "$asset_name: notarize the .app"
    zip="$WORK_DIR/$asset_name.zip"
    ditto -c -k --keepParent "$app" "$zip"
    notarize "$zip"
    rm -f "$zip"
    xcrun stapler staple "$app"
  fi

  step "$asset_name: finish the .dmg"
  finish_dmg "$dmg" "$(basename "$app")"

  if $notarize; then
    step "$asset_name: notarize the .dmg"
    notarize "$dmg"
    xcrun stapler staple "$dmg"
  fi

  step "$asset_name: verify signatures"
  verify_bundle "$app" "$dmg"

  # Version-less names keep releases/latest/download/<name> links stable.
  cp "$dmg" "$OUT_DIR/$asset_name.dmg"
  (cd "$OUT_DIR" && shasum -a 256 "$asset_name.dmg" >"SHA256SUMS-$asset_name.txt")
done

# --- Upload ------------------------------------------------------------------

if ! $upload; then
  step "Done (not uploaded): $OUT_DIR"
  ls -lh "$OUT_DIR"
  exit 0
fi

step "Uploading to the $tag draft release"
assets=("$OUT_DIR"/*)
# The release workflow may already have created the draft with the Windows and
# Linux builds, or it will add them to this one when it finishes.
if is_draft="$(gh release view "$tag" --json isDraft --jq .isDraft 2>/dev/null)"; then
  [[ "$is_draft" == true ]] || die "Release $tag is already published; its assets are not replaced."
  gh release upload "$tag" "${assets[@]}" --clobber
else
  gh release create "$tag" "${assets[@]}" \
    --verify-tag \
    --draft \
    --generate-notes \
    --title "GoJS Desktop $tag"
fi

step "Done: review the draft and publish it when every platform is there"
gh release view "$tag" --json url,assets --jq '.url, (.assets[].name | "  " + .)'
