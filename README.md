# Keep or Toss

A gamified photo and video cleaner for iOS and Android, built with Expo. Swipe through your camera roll month by month (right to keep, left to delete, up to favorite), clear duplicates, similar shots, old screenshots and large videos, and earn XP, streaks and badges while you free up space.

Everything runs on the phone. Nothing is uploaded, and nothing is deleted until you empty the in-app trash and confirm in the system dialog.

## Features

- **Swipe decks**: one per month, plus On this day, Recents, Screenshots, Videos and Random (any, photos, videos, screenshots, Live Photos). Undo, keep/delete counters, and exact file sizes for the cards coming up. Tap a video card to play or pause it, with a seek bar and a mute button (videos start muted; the choice is remembered).
- **Safe trash**: swipes only move items to the app's trash, and bulk moves are always confirmed. Restore any of them (the XP and badges trashing earned are taken back), or delete for real with the OS confirmation.
- **Look-alike finder**: on-device perceptual hashing (dHash and aHash on a 64×64 thumbnail) finds duplicates anywhere in the library and bursts of similar shots. The best copy (the largest, or the sharpest for similar shots) is kept by default. The scan shows how long it has left.
- **Blurry and accidental shots**: the same scan scores sharpness, brightness and contrast to find out-of-focus photos and near-black, blown-out or blank ones (pocket shots). Nothing is pre-selected.
- **More tools**: screenshots (older than 30 days pre-selected), large videos, your 100 biggest files, chat app media (WhatsApp, Telegram and others, filterable by folder), downloaded media, screen recordings and videos older than a year.
- **Sorting**: every tool, the trash and Compress can be sorted largest, smallest, newest or oldest. The choice is remembered per screen.
- **Compress photos**: re-encode big photos at three levels and see the real output size before saving a copy, or select several to compress (or trash) in one go.
- **Compress similar shots**: from Similar photos, compress one set or all of them. Ticked photos are compressed (plus the best shot, if you choose), one set at a time; each copy is saved in the original's folder with its EXIF date, place and camera details, so it sits in the same spot in the gallery, and the original goes to the app trash (restorable until emptied). Photos already small enough are skipped and kept. On Android this runs natively in a foreground service, so it continues in the background with progress in a notification; results that finish while the app is closed are applied the next time it opens. The Compress photos tool saves its copies the same way.
- **Apps (Android, optional)**: lists installed apps with their size, data and cache, and when each was last used. Filter unused apps (not opened in 90 days), sort, and uninstall several in a row (Android confirms each). Sizes and last-used dates need "Usage access", which the user grants in Settings only if they choose to. Clearing another app's cache or data isn't allowed by Android, so each app has a button to its App info page.
- **Files (Android, optional)**: with "All files access" (asked only when the tool is opened), finds large files, downloads, APK installers, documents, archives, audio (including WhatsApp voice notes) and empty folders. Deleting files is permanent and always confirmed. The scan reads the system file index first (results in seconds), then walks every folder on four threads for anything the index missed. It runs in the background with a notification, shows progress and time left, and its result is saved so reopening the screen is instant.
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
modules/device-storage/  local Expo module (Android): installed apps and file cleanup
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

- **Smoothness**: app data is split into separate React contexts (actions, settings, library, sizes, fingerprints, scan progress), so a running scan or arriving file sizes only re-render what shows them. Look-alike groups are computed once in a shared provider and regrouped at most every few seconds during a scan, which also slows down while a swipe session is open.
- **Permissions**: the Apps and Files tools declare `QUERY_ALL_PACKAGES`, `REQUEST_DELETE_PACKAGES`, `PACKAGE_USAGE_STATS` and `MANAGE_EXTERNAL_STORAGE`; background work adds `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC` and `POST_NOTIFICATIONS` (asked the first time a scan or compression starts, on Android 13+). None of these shows a prompt at install. Usage access and all files access are special permissions the user turns on in Settings, and the app only sends them there after they open the tool and opt in. Google Play restricts these permissions, so a Play Store build would need to drop the module.
- **Size**: no heavy dependencies (no ML, no analytics). Android release builds use R8 minification, resource shrinking, compressed native libraries and arm64 only, and only the two font weights the app uses are bundled.
- **Fast start**: the library list, file sizes and look-alike fingerprints are cached on the phone. The app opens with the last known library and refreshes it in the background.
- **Exact sizes**: these are read lazily from the file system. Until then, sizes are estimated from resolution and format, and shown with "≈". On iOS, items stored only in iCloud are never downloaded just to measure them.
- **Favorites**: these are kept inside the app. Android would otherwise show a system dialog for every favorite.
- **Compressed copies**: these are saved as new photos dated today. The original stays until you trash it.
