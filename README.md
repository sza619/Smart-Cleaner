# Keep or Toss

A gamified photo and video cleaner for iOS and Android, built with Expo. Swipe through your camera roll month by month (right to keep, left to delete, up to favorite), clear duplicates, similar shots, old screenshots and large videos, and earn XP, streaks and badges while you free up space.

Everything runs on the phone. Nothing is uploaded, and nothing is deleted until you empty the in-app trash and confirm in the system dialog.

## Features

- **Swipe decks**: one per month, plus On this day, Recents, Screenshots, Videos and Random (any, photos, videos, screenshots, Live Photos). Undo, keep/delete counters, and exact file sizes for the cards coming up.
- **Safe trash**: swipes only move items to the app's trash. Restore any of them, or delete for real with the OS confirmation.
- **Look-alike finder**: on-device perceptual hashing (dHash and aHash on a 32×32 thumbnail) finds duplicates anywhere in the library and bursts of similar shots. The best copy (the largest, or the sharpest for similar shots) is kept by default.
- **Screenshots and large videos**: one-tap review. Screenshots older than 30 days are pre-selected.
- **Compress photos**: re-encode big photos at three levels and see the real output size before saving a copy.
- **Gamification**: XP and levels, daily quest, streaks, 17 badges, and a results screen after every session.
- **Themes**: System (default), Light and Dark.

## Project layout

```
src/app/            routes (Expo Router)
  (tabs)/           Home, Swipe (decks), Tools, Trophies
  swipe.tsx         swipe session
  results.tsx       session results
  review/[kind].tsx duplicates · similar · screenshots · videos
  trash.tsx, compress.tsx, settings.tsx
src/components/     UI kit, swipe card, icons, thumbnails
src/lib/            state, media access, hashing, grouping, decks, gamification
src/lib/__tests__/  unit tests
```

## Develop

```bash
npm install
npm run typecheck && npm run lint && npm test
```

The app needs full photo library access, so use a **development build** rather than Expo Go:

```bash
npx expo run:android      # or: npx expo run:ios   (local toolchains)
# or build in the cloud:
npx eas-cli@latest build --profile development --platform android
npx expo start --dev-client
```

## Build a test APK on your computer

Needs Node, JDK 17 and the Android SDK (Android Studio installs both).

```bash
npm install
npx expo prebuild --platform android --clean   # regenerate android/ after any app.json change
cd android && ./gradlew assembleRelease
# APK: android/app/build/outputs/apk/release/app-release.apk
```

The APK is built for 64-bit ARM phones only (`buildArchs` in `app.json`), which covers practically every Android phone in use. It's signed with the debug key, so it's fine for sideloading but not for the Play Store.

## Release builds

```bash
npx eas-cli@latest login
npx eas-cli@latest build:configure          # creates eas.json, links the project
npx eas-cli@latest build --platform android --profile production   # .aab for Play Store
npx eas-cli@latest build --platform ios --profile production       # .ipa for App Store
npx eas-cli@latest submit --platform android|ios
```

Bundle ID and package name are `com.sza619.keeportoss`. Change them in `app.json` before the first store upload if you want a different one.

## Notes

- **Size**: no heavy dependencies (no ML, no analytics). Android release builds use R8 minification, resource shrinking, compressed native libraries and arm64 only, and only the two font weights the app uses are bundled.
- **Fast start**: the library list, file sizes and look-alike fingerprints are cached on the phone. The app opens with the last known library and refreshes it in the background.
- **Exact sizes**: these are read lazily from the file system. Until then, sizes are estimated from resolution and format, and shown with "≈". On iOS, items stored only in iCloud are never downloaded just to measure them.
- **Favorites**: these are kept inside the app. Android would otherwise show a system dialog for every favorite.
- **Compressed copies**: these are saved as new photos dated today. The original stays until you trash it.
