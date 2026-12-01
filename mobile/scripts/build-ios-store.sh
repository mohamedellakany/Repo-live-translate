#!/usr/bin/env bash
# Build the App Store version of the iPhone app and upload it to App Store Connect (paid Apple Developer team).
#
# Usage (from mobile/):   TEAM=<your Team ID> npm run build:ios-store
#
# Needs: Xcode signed in to the Apple ID of the developer account (Xcode > Settings > Accounts).
# Options (environment variables):
#   TEAM          Apple Developer team ID (required; developer.apple.com > Account > Membership details)
#   BUILD_NUMBER  App Store build number   (default: the git commit count; must be higher than the last upload)
#   NO_UPLOAD=1   only build the .ipa (upload it yourself with Apple's Transporter app)
#   OUT_DIR       where to save the .ipa   (default: ~/Downloads/Apps)
set -euo pipefail

MOBILE="$(cd "$(dirname "$0")/.." && pwd)"
: "${TEAM:?Set TEAM to your Apple Developer Team ID, e.g. TEAM=ABCDE12345 npm run build:ios-store}"
export EXPO_PUBLIC_API_URL="${API_URL:-https://api.lisancast.com}"
export EXPO_PUBLIC_WEB_URL="${WEB_URL:-https://app.lisancast.com}"
export IOS_BUILD_NUMBER="${BUILD_NUMBER:-$(git -C "$MOBILE" rev-list --count HEAD)}"
OUT_DIR="${OUT_DIR:-$HOME/Downloads/Apps}"
WORK="${TMPDIR:-/tmp}/lisancast-ios-store"
rm -rf "$WORK" && mkdir -p "$WORK" "$OUT_DIR"

cd "$MOBILE"
VERSION_NAME="$(grep -m1 -E '^\s*version: "' app.config.ts | sed -E 's/.*"(.*)".*/\1/')"

echo "==> Generating the native iOS project"
saved="$(mktemp)"; cp package.json "$saved"
npx expo prebuild --platform ios --clean
cp "$saved" package.json; rm -f "$saved"

echo "==> Archiving version $VERSION_NAME ($IOS_BUILD_NUMBER) for $EXPO_PUBLIC_API_URL (several minutes)"
(cd ios && xcodebuild -workspace LisanCast.xcworkspace -scheme LisanCast -configuration Release \
  -destination "generic/platform=iOS" -archivePath "$WORK/LisanCast.xcarchive" \
  DEVELOPMENT_TEAM="$TEAM" CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates -quiet archive)
APP="$WORK/LisanCast.xcarchive/Products/Applications/LisanCast.app"
grep -aq "${EXPO_PUBLIC_API_URL#https://}" "$APP/main.jsbundle" || { echo "The build doesn't contain $EXPO_PUBLIC_API_URL"; exit 1; }
codesign -d --entitlements :- "$APP" 2>/dev/null | grep -q "com.apple.developer.applesignin" || { echo "The build is missing the Sign in with Apple entitlement"; exit 1; }

DEST=export; [ "${NO_UPLOAD:-0}" = 1 ] || DEST=upload
cat > "$WORK/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$DEST</string>
  <key>teamID</key><string>$TEAM</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST

echo "==> $( [ "$DEST" = upload ] && echo "Uploading to App Store Connect" || echo "Exporting the .ipa")"
xcodebuild -exportArchive -archivePath "$WORK/LisanCast.xcarchive" -exportPath "$WORK/export" \
  -exportOptionsPlist "$WORK/ExportOptions.plist" -allowProvisioningUpdates -quiet

if [ "$DEST" = upload ]; then
  echo "Done: version $VERSION_NAME ($IOS_BUILD_NUMBER) uploaded. It appears in App Store Connect > TestFlight after ~15-30 min."
else
  IPA="$OUT_DIR/LisanCast-$VERSION_NAME-$IOS_BUILD_NUMBER.ipa"
  cp "$WORK/export/"*.ipa "$IPA"
  echo "Done: $IPA (upload it with Apple's Transporter app)"
fi
