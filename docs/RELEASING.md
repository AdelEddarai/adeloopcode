# Releasing ACode

Installed copies update through electron-updater from GitHub Releases (the `publish` block in
`package.json`'s build config; the running app's side is `src/desktop-update.ts` + `src/client/AppUpdate.tsx`).
Until a release is published the feed is empty and the app's update row honestly says so. Cutting one is
a tag push:

1. **Bump the version** in `package.json` and the two `version` fields at the top of `package-lock.json`
   (the release must be newer than what installed copies run — they compare against releases).
2. **Commit** the bump (message e.g. `Release v0.5.0`), then **tag and push both**: `git tag v0.5.0 && git push origin master v0.5.0`.
   The tag name must match the package version.
3. **Watch `.github/workflows/release.yml`**: it builds `dist/` (`scripts/build-local-desktop.mts`), then
   electron-builder packages NSIS (Windows), dmg+zip (macOS) and AppImage (Linux) and publishes them —
   plus each platform's `latest.yml` feed — to a GitHub Release for the tag. A manual run from the
   Actions tab with "publish" off rehearses the same build and keeps installers as artifacts instead.
4. **Verify the release page**: assets present for all three platforms, and `latest.yml` per platform
   naming the new version. Installed copies then offer the update on their next check (≤10 min, or
   instantly from Settings → About → Check for updates).
5. **Package managers** (follow-ups, not wired into CI): bump `packaging/winget/manifests/...` and submit
   to microsoft/winget-pkgs; copy `Casks/acode.rb` into the homebrew tap it is served from (its URL is
   `releases/latest`, so it needs no version edit); the AUR `PKGBUILD` follows the same pattern.

## Signing (not yet wired)

Releases are unsigned today: first install shows Windows SmartScreen / macOS Gatekeeper prompts, and
macOS copies cannot self-update (Squirrel.Mac refuses unverified apps — their update row already says
"download the latest instead"). To fix properly: add an Apple Developer certificate
(`CSC_LINK`/`CSC_KEY_PASSWORD`, plus `APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID` for
notarization) and a Windows code-signing certificate (or Azure Trusted Signing) as repository secrets,
drop `CSC_IDENTITY_AUTO_DISCOVERY: "false"` from the workflow, and the same publish step signs without
further changes.
