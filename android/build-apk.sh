#!/bin/bash
# Builds build/Delaware-Sports.apk. Needs a JDK, Android build-tools 35 and android.jar (API 34).
# The signing key is NOT in this repo. Set KEYSTORE=/path/to/key and KS_PASS=its password.
# Phones only accept an update signed with the same key, and with a higher versionCode.
set -e
cd "$(dirname "$0")"
BT=${BT:-$HOME/sdk/bt/android-15}; JAR=${JAR:-$HOME/sdk/p34/android-34/android.jar}
rm -rf build && mkdir -p build/gen build/cls build/dex
$BT/aapt2 compile --dir res -o build/res.zip
$BT/aapt2 link -I $JAR --manifest AndroidManifest.xml --java build/gen -o build/unsigned.apk build/res.zip
javac -nowarn -source 8 -target 8 -bootclasspath $JAR -d build/cls $(find build/gen src -name '*.java') 2>&1 | grep -v -i 'warning\|JAVA_TOOL' || true
$BT/d8 --release --min-api 24 --lib $JAR --output build/dex $(find build/cls -name '*.class')
(cd build/dex && zip -q ../unsigned.apk classes.dex)
$BT/zipalign -f 4 build/unsigned.apk build/aligned.apk
$BT/apksigner sign --ks "$KEYSTORE" --ks-pass env:KS_PASS --out build/Delaware-Sports.apk build/aligned.apk
rm -f build/Delaware-Sports.apk.idsig; ls -l build/Delaware-Sports.apk
