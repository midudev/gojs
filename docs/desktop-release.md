# Desktop releases

Desktop releases are reproducible builds from stable tags. The bundled runtime is
Node.js `26.5.0`, downloaded from nodejs.org and verified against the official
`SHASUMS256.txt`.

## Prepare a release

1. Set the same stable version in `package.json`, `src-tauri/Cargo.toml`,
   `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`:

   ```sh
   bun run version:set 1.2.3
   bun run version:check 1.2.3
   ```

2. Commit the version change, create the tag `v1.2.3` on that commit and push it.
   The release workflow builds Windows and Linux.

3. Build, sign, notarize and upload macOS from a Mac (see [macOS](#macos)):

   ```sh
   git switch --detach v1.2.3
   bun run release:macos
   ```

Only tags matching `vX.Y.Z` exactly start the release workflow. The workflow can
also be started manually with an existing stable tag. Before any build starts,
it verifies that all four files use the version of the tag. The macOS script
runs the same check, and before uploading it also requires a clean working tree
whose `HEAD` is the tag, as pushed to `origin`.

## Build outputs

The workflow builds two independent targets in parallel:

- Windows x64 (`x86_64-pc-windows-msvc`, on `windows-2025`)
- Linux x64 (`x86_64-unknown-linux-gnu`, on `ubuntu-22.04`, the oldest
  supported Ubuntu, so the AppImage and `.deb` work with older glibc versions)

`bun run release:macos` builds the other two on a Mac, one after the other:

- macOS Apple Silicon (`aarch64-apple-darwin`)
- macOS Intel (`x86_64-apple-darwin`, cross-compiled)

Each build downloads the Node.js runtime for its own OS and architecture. Release
assets get stable, version-less names, so
`https://github.com/midudev/gojs/releases/latest/download/<name>` always points
to the newest published release (the landing page links to these):

| Platform | Assets |
| --- | --- |
| macOS Apple Silicon | `GoJS-macOS-arm64.dmg` |
| macOS Intel | `GoJS-macOS-x64.dmg` |
| Windows x64 | `GoJS-Windows-x64-setup.exe`, `GoJS-Windows-x64.msi` |
| Linux x64 | `GoJS-Linux-x64.AppImage`, `GoJS-Linux-x64.deb`, `GoJS-Linux-x64.rpm` |

Each target also produces a `SHA256SUMS-<name>.txt` file.

Build outputs are retained as workflow artifacts. Whichever finishes first, the
workflow (once both of its targets succeed) or `bun run release:macos`, creates a
single draft GitHub release; the other adds its assets to that draft. Rerunning
either one replaces its own assets in the draft, and both refuse to touch a
release that is already published. Review the draft and check that all eleven
assets are there before publishing it.

## Workflow security

- Every action is pinned to a full commit SHA, and Dependabot
  (`.github/dependabot.yml`) proposes updates after a 7-day cooldown. The
  repository requires SHA-pinned actions.
- Workflows start with no permissions; each job requests only what it needs, and
  checkouts never persist the `GITHUB_TOKEN`.
- The release workflow uses no caches, so a poisoned cache entry can never end
  up in a signed binary.
- The app is compiled before any signing credential exists in the job. The
  Azure login and signing only happen afterwards, in `bun run tauri bundle`, so
  build scripts of npm packages and crates never see them.
- No Apple certificate or key is stored in GitHub: macOS is signed and notarized
  on a Mac.
- Signing secrets and variables live in the `release` environment, which only
  accepts runs from `v*.*.*` tags and from `main` (for manual re-runs).
- CI runs [zizmor](https://docs.zizmor.sh) on every push and pull request to
  catch insecure workflow patterns.

## Signing

### macOS

macOS releases are built on a Mac with `bun run release:macos`
(`scripts/release-macos.sh`) and signed with the **Developer ID Application**
certificate of the login keychain, so the certificate never leaves that Mac.
The script picks the only Developer ID identity it finds; set
`APPLE_SIGNING_IDENTITY` when there is more than one.

Notarization uses `notarytool` credentials saved in the keychain from an App
Store Connect API key, never an Apple ID: an app-specific password would also
unlock the account's iCloud data if it ever leaked. Notarization belongs to the
team, not to an app, so any profile of the team works. Save one once (the `.p8`
can be deleted afterwards):

```sh
xcrun notarytool store-credentials gojs --key AuthKey_<KEY_ID>.p8 --key-id <KEY_ID> --issuer <ISSUER_ID>
```

The script uses the profile `gojs`. To use another one, set
`GOJS_NOTARY_PROFILE` in `.env.release.local` at the repository root
(git-ignored):

```sh
GOJS_NOTARY_PROFILE=midulive
```

Tauri cannot notarize with a keychain profile, so it only signs, and the script
notarizes. For each architecture it:

1. Fetches the Node.js runtime and runs `bun run tauri build`, which signs the
   `.app` and the `.dmg`.
2. Notarizes the `.app` and staples its ticket.
3. Finishes the `.dmg`: removes its hidden files and has Finder read the
   window background from `GoJS.app/Contents/Resources/dmg-background.tiff`
   (`bundle > macOS > files` in `tauri.conf.json`). Tauri's script parks
   hidden files beside the window, and Finder shows a scroll bar for them when
   hidden files are visible. When notarizing, it also staples the ticket to
   the copy of the `.app` inside the image, so it opens offline once dragged to
   `/Applications`, then rebuilds and re-signs the image. Finder lays out the
   window, so the terminal needs permission to control Finder, and no other
   `GoJS` volume may be mounted.
4. Notarizes and staples the `.dmg`, and checks everything with `codesign`,
   `spctl` and `stapler`.

The assets and their `SHA256SUMS-<name>.txt` files are written to
`src-tauri/target/release-assets/` and uploaded to the draft release with `gh`.

`bun run release:macos --no-upload --arch arm64` makes a test build of the current
checkout without git checks or upload. It is notarized when the profile is
valid, and only signed otherwise.

Tauri signs the app but copies resources verbatim, and the official Node.js
binary requests `get-task-allow`, which notarization rejects. The
`beforeBundleCommand` (`bun run desktop:sign-runtime`) therefore re-signs
`runtime/bin/node` first with the hardened runtime and the entitlements in
`src-tauri/node-runtime.entitlements`.

### Windows

Windows signing is optional: without the configuration below the workflow
produces unsigned installers without failing. Configure it under **Settings →
Environments → release**; variables hold identifiers that are not sensitive.

Windows signing uses [Azure Artifact Signing](https://learn.microsoft.com/azure/artifact-signing/quickstart)
with OpenID Connect, so there is no Azure secret at all. Code signing keys must
live in an HSM, so exportable `.pfx` certificates are no longer issued.

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `AZURE_CLIENT_ID` | client ID of the Entra app registration |
| Variable | `AZURE_TENANT_ID` | Entra tenant ID |
| Variable | `ARTIFACT_SIGNING_ENDPOINT` | regional endpoint, for example `https://weu.codesigning.azure.net` |
| Variable | `ARTIFACT_SIGNING_ACCOUNT` | Artifact Signing account name |
| Variable | `ARTIFACT_SIGNING_PROFILE` | Public Trust certificate profile name |

The app registration needs the *Artifact Signing Certificate Profile Signer*
role on the account and a federated credential for GitHub Actions with:

- Organization `midudev`, repository `gojs`
- Entity type **Environment**, name `release`

The workflow logs in with `azure/login`, downloads the pinned
`Microsoft.ArtifactSigning.Client` dlib and verifies its checksum. The custom
Tauri signing command (`scripts/sign-windows.ps1`) then signs the application
executable, uninstaller, and final installers through `signtool`, timestamped by
Microsoft. A final step fails the build if any installer is not validly signed
and timestamped.

### Linux and provenance

Linux packages are not code signed. Every Windows and Linux asset gets a GitHub
build provenance attestation instead, so anyone can verify that a file was built
by this workflow from this repository (the macOS disk images are built locally,
so they carry Apple's notarization instead):

```sh
gh attestation verify GoJS-Linux-x64.AppImage --repo midudev/gojs
```

## Future automatic updates

Do not enable Tauri's updater until its signing key exists. Enabling
`createUpdaterArtifacts` without a private key makes release builds fail.

To activate it later:

1. Generate a Tauri updater keypair and commit only the public key.
2. Add `tauri-plugin-updater` to Rust and the updater capability/configuration.
3. Set `bundle.createUpdaterArtifacts` to `true` and point the endpoint to:

   ```text
   https://github.com/midudev/gojs/releases/latest/download/latest.json
   ```

4. Add both secrets to the `release` environment, and to the environment of
   `bun run release:macos`:
   - `TAURI_SIGNING_PRIVATE_KEY`
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
5. Pass them to the `Bundle and sign` step. `latest.json` must list every
   platform, so merge the macOS entries into the one the workflow uploads, and
   verify that the draft contains it plus the expected `.sig` files before
   publishing it.

## Local runtime targets

`bun run node:fetch` defaults to the current machine. Cross-target selection is
available for release automation:

```sh
NODE_PLATFORM=darwin NODE_ARCH=arm64 bun run node:fetch
```

`NODE_PLATFORM` accepts `darwin`, `linux` or `win32`.
`NODE_ARCH` accepts `arm64` or `x64`.
