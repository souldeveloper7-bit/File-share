# FlashDrop Nearby 1.0
Native Android 10+ app; separate from FlashDrop Pro cloud. Requires compatible Google Play services. Nearby Connections P2P_POINT_TO_POINT selects available Bluetooth/Wi-Fi transports without an internet connection. No cloud payload storage. The app has no direct HTTP client; Cloud Share opens the existing website in a browser. Google Play services may collect SDK usage telemetry when internet is available.

## Build
Android SDK 35, JDK 17, Gradle 8.9. Run from android-nearby:
```sh
gradle :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```
APK: app/build/outputs/apk/debug/app-debug.apk.
The GitHub Actions workflow builds a debug-signed test APK. For distribution use your own protected release signing key. Do not publish the debug build as production.

## Use
Install the same app on both Android devices. Turn on Wi-Fi and Bluetooth, grant necessary nearby permissions. Receiver taps Receive; sender selects local files or opens an Android Share menu and selects FlashDrop Nearby. Choose the receiver and compare pairing codes on both phones. Accept the file on the receiving phone. Keep both apps open and screens on. Downloads/FlashDrop contains completed files. Folder sharing flattens names with a prefix; folder hierarchy is not recreated. Cancel stops the session; retry starts over. No artificial byte-size cap, but available storage, file provider and SDK constraints apply. Max 2000 files per batch. Files hosted only by cloud document providers must first be downloaded locally. iOS is not included.

## Physical acceptance checklist (not automated)
Two Android phones with Play services: disable mobile data and disconnect Wi-Fi from internet while leaving Wi-Fi and Bluetooth enabled. Test discovery, matched and rejected pairing, 1 byte, 10 MB, 100 MB and a multi-GB file, multiple files, folder, text and Android Share menu. Compare SHA-256 hashes on both devices; confirm names, cancel midway, deny permissions, disconnect, low disk space, retry, and verify no cloud traffic or app auto-opening of received files. Record speed by device pair and link quality. No claim of identical Quick Share speed until tested.

YASH BUILD
