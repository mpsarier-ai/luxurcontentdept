#!/bin/sh
# Xcode Cloud: corre justo después de clonar el repo.
# Pods/ y node_modules/ no están versionados, así que sin esto el archive falla con
# "Unable to open base configuration reference file ... Pods-App.release.xcconfig".
set -e

export HOMEBREW_NO_AUTO_UPDATE=1
export HOMEBREW_NO_INSTALL_CLEANUP=1
brew install node cocoapods

cd "$CI_PRIMARY_REPOSITORY_PATH/ios-app"
npm install
# Genera capacitor.config.json y public/ dentro del proyecto iOS y corre `pod install`.
npx cap sync ios
