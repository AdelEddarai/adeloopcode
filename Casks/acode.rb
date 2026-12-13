cask "acode" do
  arch arm: "arm64", intel: "x64"

  version :latest
  sha256 :no_check

  url "https://github.com/AdelEddarai/adeloopcode/releases/latest/download/ACode-#{arch}.dmg",
      verified: "github.com/AdelEddarai/adeloopcode/"
  name "ACode"
  desc "One app for all your coding agents"
  homepage "https://github.com/AdelEddarai/adeloopcode"

  depends_on macos: :monterey

  app "ACode.app"

  zap trash: [
    "~/.friday",
    "~/Library/Application Support/ACode",
    "~/Library/Logs/ACode",
    "~/Library/Preferences/com.adeleddarai.acode.local.plist",
    "~/Library/Saved Application State/com.adeleddarai.acode.local.savedState",
    # Left behind by builds still named Friday, so an upgrade's uninstall clears both.
    "~/Library/Application Support/friday-work",
    "~/Library/Logs/friday-work",
    "~/Library/Preferences/com.tryfridaywork.friday.local.plist",
    "~/Library/Saved Application State/com.tryfridaywork.friday.local.savedState",
  ]
end
