# Lotería PWA

The normal application is an installable PWA. Docker, Kubernetes, and AI are retained as developer tooling and are inactive at the normal app URL.

## Google Analytics

The GA4 web stream measures the hosted game at `https://itshaysus.github.io/loteria/`, including the iPhone and iPad installation guide. Analytics starts only when a visitor opts in. They can change that choice through **Ajustes → Privacidad** or the [privacy policy](https://itshaysus.github.io/loteria/privacy.html). The policy page manages the preference without loading GA4 itself. Native iOS and Android builds skip the tag and analytics controls.

The game sends a pageview, `game_start`, `game_complete`, and artwork or caller preference changes after consent. It passes `utm_source`, `utm_medium`, `utm_campaign`, and `utm_id` as campaign fields when their values are letters, numbers, spaces, dots, underscores, or hyphens. Other query parameters and URL fragments are omitted. Automatic service-worker update reloads skip a pageview when the previous page already sent one.

## Search visibility

The public page sets its title, description, canonical URL, and social-sharing metadata in `index.html`. The [Spanish card and accessibility guide](https://itshaysus.github.io/loteria/guia.html) is published as static HTML and linked from the game header and public introduction. The Google Search Console verification file must remain published at the project site root. Update the canonical and social URLs if the public site URL changes.

## Production hosting on Cloudflare

Production is a Cloudflare Worker named `loteria` serving static assets. Cloudflare should connect to the `ItsHaysus/loteria` GitHub repository with `master` as its production branch. There is no build step; the deploy command is `npx wrangler deploy` from the repository root.

`wrangler.jsonc` defines the Worker, and `.assetsignore` restricts uploads to the PWA shell, card art, recorded audio, backgrounds, and icons. Docker, Kubernetes, tests, and API source remain in the repository but are not published as web assets.

### Ko-fi and web ads

**Apoyar** in the game header opens the Ko-fi link and the **Ya aporté, ocultar anuncios de la guía** button. Marking that you've contributed hides the guide banner and **Apoyar** in that browser. Clearing the site's data resets the preference.

Live banner ads require an approved AdSense site. Keep Auto ads off for `itshaysus.github.io` and use the manual guide placement. The portfolio repository publishes Google's authorized seller record at `https://itshaysus.github.io/ads.txt`. Configure the site's consent messages in AdSense before serving ads. [AdSense site approval](https://support.google.com/adsense/answer/7584263), [Auto ads settings](https://support.google.com/adsense/answer/9305577), [AdSense consent messages](https://support.google.com/adsense/answer/7670013).

The verification meta tag is in `index.html`. `guia.html` contains the single manual display unit, with its publisher and slot IDs in `data-ad-client` and `data-ad-slot`. `guide-ads.js` requests it on `https://itshaysus.github.io` at viewport widths of 1280 CSS pixels or more, when the guide is visible and online. The guide remains readable offline and when the ad script is blocked.

### Complete a pull request

Use the **Complete pull request** Actions workflow with the PR number. It only acts on an open, non-draft, mergeable PR whose status checks pass. It approves the PR, squash-merges it into `master`, and deletes the head branch.

For a one-time manual deployment from a development machine with Node.js installed:

```sh
npx wrangler login
node tests/check-deck.mjs
npx wrangler deploy
```

## Refresh an installed PWA

The `pwa-version` meta value in `index.html` is the PWA cache version and appears in a small watermark at the bottom right. Increment it when publishing changed app assets, including card images or recorded calls. On the next online launch, the app checks for the new worker; it installs a new cache, removes the previous `card-dealer-*` cache on activation, reloads, and preloads the current deck. This refreshes downloaded assets without reinstalling the PWA. User preferences stored in local storage are preserved. This PWA cache version is separate from the Android app version in `package.json`.

## Build a sideloadable Android APK

The Android app bundles the same static game files, so it does not depend on the hosted site to launch or load cards and recorded calls. Building requires Node.js 22+, JDK 21, and Android SDK Platform 36. The Gradle wrapper downloads Gradle and the required Build Tools on the first build.

From the repository root, install the JavaScript dependencies and build the debug APK:

```sh
npm ci
npm run android:build
```

The installable debug APK is created at `android/app/build/outputs/apk/debug/app-debug.apk`. It is debug-signed for testing and sideloading; Android may ask the recipient to allow installation from the app used to open the file. Debug builds from different machines may not update each other.

`npm run android:build` stages only the game and its runtime assets in an ignored directory before syncing Capacitor. Update the app's Android icon from `icons/loteria-icon.svg`; it is regenerated during the build. No Google Play account or publishing setup is needed.

### Automated signed releases

`package.json` is the source of the app's `versionName`; it is currently `1.5.1`. GitHub Actions builds debug APK artifacts for pull requests to `master` and pushes to `master`. A signed release requires a matching `v`-prefixed tag, so the first release should use `v1.5.1`. The workflow checks the tag against `package.json`, and uses the increasing Actions workflow run number for Android's `versionCode`. For the next release, bump the package version and create a tag with the same version.

Before creating a release tag, add these repository Actions secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. Generate one keystore and retain a secure backup; every update must use the same keystore or Android will reject it as an update. Never commit the keystore or its passwords.

The existing `v1.0.0` APK is debug-signed, so it must be uninstalled before installing the first release-signed APK. Subsequent signed releases will update normally.

## Build the iOS app

The Capacitor iOS app bundles the game, card art and recorded calls for offline play. It does not include AI clues. On a Mac with Xcode 26 or later and Node.js 22 or later, run:

```sh
npm ci
npm run ios:open
```

This stages the web assets, syncs the native project and opens it in Xcode. Select a simulator or configure a signing team and bundle identifier for a physical device, then run the App scheme. Run `npm run ios:sync` after changing game assets before building in Xcode. The iOS shell uses the same manual controls and settings as the web game, with native on-device voice pause on supported iPhones running iOS 26 or later. Verify recorded audio and gameplay on a physical device before release.

### iOS verification and release

GitHub Actions builds the unsigned iOS Simulator target on pull requests and pushes to master. This checks compilation; it does not verify playback, signing, or device behavior.

Before release, install a signed build on a physical iPhone and record the device model, iOS version, and results:

1. Turn on Airplane Mode and launch the app. Start a game and verify card images and recorded calls, including the intro.
2. Pause, resume, restart, and change speed. Check that the card sequence and remaining count stay correct.
3. Change the theme, artwork, and caller; relaunch and check that preferences persist. Rotate between portrait and landscape and check controls and safe areas.
4. Background and foreground the app during a round and during a call. Test an audio interruption and verify that play can be resumed without skipped or duplicate cards.
5. Check the microphone status in Settings. Voice pause is optional and should be treated as unavailable unless recognition and suppression of the app's own calls are verified on the device. Manual controls must continue to work.

The iOS app has its own release version. Set `MARKETING_VERSION` (version shown by iOS) and `CURRENT_PROJECT_VERSION` (build number) in the App target for both Debug and Release. Increase the build number for each distributed build. The package and PWA versions are tracked separately.

For distribution, use an Apple Developer team and an App Store Connect app record with the same unique bundle identifier. In Xcode, set the team under Signing & Capabilities, set the marketing version and increment the build number, select a generic iOS device, and use Product → Archive. Validate the archive and distribute it to App Store Connect. After processing, invite TestFlight testers and complete the device checks above. Before submitting for review, supply the required app information, screenshots, privacy disclosures, and review details in App Store Connect. Signing, TestFlight, and submission require the appropriate Apple account access and have not been performed by this repository's CI.

### Voice pause in an installed iOS IPA

On a supported iPhone running iOS 26 or later, open **Ajustes → Usar micrófono**. If prompted, tap **Preparar español** to download the system model, then tap **Usar micrófono** again and grant microphone access. Start a game and say **“¡Buenas!”** on its own after a caller finishes. The app pauses the round so you can check the board.

The installed app uses Apple’s native SpeechAnalyzer. Recognition stays on the iPhone after the one-time model download. The app listens between calls during active play and stops listening during calls, while paused, in settings, or when the app leaves the foreground. Manual pause remains available when the feature is off, permission is denied, or no supported Spanish model is available. [Apple’s SpeechAnalyzer documentation](https://developer.apple.com/documentation/speech/speechanalyzer)

The earlier IPA relied on Web Speech in Capacitor. On an iPhone 16 Pro Max running iOS 27.2.1, the web view exposed a prefixed speech constructor without the local recognition API required by the game. Native speech in the IPA bypasses that limitation. The browser version still uses its existing on-device Web Speech checks.

## Install on iPhone

Serve the checkout over HTTPS (or use localhost for desktop development), open it in Safari, then choose **Share → Add to Home Screen → Add**. Launch Lotería from its Home Screen icon so it runs in standalone mode. Check portrait and landscape, confirm the game stays fixed when you swipe, and use the arrows under **Repartidas** to review older calls. Confirm recorded calls play when you start the game.

The smoke test checks caller playback and covers exact CSS viewports for iPhone SE, 13 mini, 15, 18 Pro, Air, 18 Pro Max, and iPhone Duo outer/inner displays. It checks safe-area layout, 44px touch targets, overflow, card rendering, and that the normal PWA keeps AI hidden. With a static server on port 8000 and geckodriver on port 4444:

```sh
deno run \
  --allow-net=127.0.0.1:4444,127.0.0.1:8000,127.0.0.1:9222 \
  --allow-write=/tmp/loteria-iphone-layouts \
  tests/pwa-iphone-layout.mjs
```

Use a physical iPhone to verify Mobile Safari and Home Screen playback.

### Verify the “¡Buenas!” pause

Run `node --test tests/voice-pause.test.mjs` to check recognition events, consent, and failure handling with a simulated recognizer. For the real-device check, serve the repository over HTTPS on a development origin and open `/tests/voice-pause-device.html` in Safari. Install that test page as a Home Screen web app and repeat the test from its icon. The test page uses the same on-device recognition code and the original calls.

1. Tap **Use microphone** and say “¡Buenas!” before playing audio. If Spanish needs to be prepared, confirm the language-pack download with **Prepare Spanish**, then tap **Use microphone** again.
2. Play the intro and three card calls. Confirm that the command count stays unchanged during playback, including the “Buenas” in the intro. Say “¡Buenas!” after each call finishes and check that the count increases. Background the app, return, and check for another result. Record the OS and browser versions, launch context, final results, and any false triggers or missed commands. If the status is `unsupported`, record that result and verify manual play in the installed game.
3. On devices that return results, install the game from its own URL and opt in from **Ajustes**. Test quiet speech, normal conversation, and table noise. After a voice pause, verify the same card and remaining count and use **Continuar** to resume. Check that disabling the mic or denying its permission leaves the manual controls working.

#### Physical iPhone results

Tested PWA 1.5.8 over HTTPS on November 29, 2026.

| Device / OS | Launch context | On-device recognizer API | Microphone prompt | Intro and card behavior | Background return | Final “¡Buenas!” result |
| --- | --- | --- | --- | --- | --- | --- |
| iPhone17,2 / iOS 27.2.1 | Voice test in Safari tab | `unsupported` | Not measured | Not measured | Not measured | Not measured. Recognition unavailable. |
| iPhone17,2 / iOS 27.2.1 | Voice test from the Home Screen | `unsupported` | Not measured | Not measured | Not measured | Not measured. Recognition unavailable. |
| iPhone17,2 / iOS 27.2.1 | Lotería from the Home Screen | **Ajustes** reported recognition unavailable | Not measured | Recorded card audio played. Start, pause, and resume worked in the same round. Intro behavior was not measured. | Not measured | Not measured. Recognition unavailable. |

The iPhone supported manual play only in the tested build. Misses and false triggers under table noise were not measured. The issue remains open pending final results before and after caller playback with on-device or approved browser-managed recognition. [Issue #27](https://github.com/ItsHaysus/loteria/issues/27)

### Voice pause in the installed PWA

In the installed Home Screen game, open **Ajustes → Usar micrófono**. Select **Preparar español** once to download about 19 MB of model and runtime files, then enable the microphone and allow access. After setup, say “¡Buenas!” between calls to pause. Detection runs on the phone. The PWA remembers your microphone preference and restores it when you start the next round after reopening. The browser may request permission again. The IPA uses Apple’s native speech recognizer.

The deployed browser assets in `pwa-voice/` are generated with `node scripts/build-pwa-keyword-test.mjs pwa-voice --gameplay`. When replacing those assets, advance the voice cache version in the browser session and service worker together.

### Evaluate offline “¡Buenas!” detection for the PWA

The browser microphone test for [issue #45](https://github.com/ItsHaysus/loteria/issues/45) runs a pinned Spanish keyword model in a WebAssembly worker. Building the test downloads the model. Once served, the page reads the model from its own origin and processes microphone audio locally.

```sh
npm ci
test_dir=$(mktemp -d)
node scripts/build-pwa-keyword-test.mjs "$test_dir"
python3 -m http.server 8000 --directory "$test_dir"
```

Open `http://localhost:8000` on the build machine. For phone testing, serve the generated directory from an HTTPS test origin so the browser can grant microphone access. Tap **Iniciar prueba**, say “¡Buenas!” several times, and compare the detection count with other phrases and recorded calls. The test stops the microphone when hidden or closed. This page evaluates the detector separately from gameplay. PWA installation, asset caching for Airplane Mode, and between-call integration are tracked in the issue.

The [Spanish Zipformer model](https://huggingface.co/jguerrisi/sherpa-onnx-kws-zipformer-es-3M-2026-08-08) and [Sherpaw runtime](https://github.com/moeru-ai/sherpaw) are Apache-2.0.

## Run locally with Docker

From the repository root, build the image and run it with Docker running.

```sh
docker build -t loteria:local .
docker run --rm -p 127.0.0.1:8080:80 loteria:local
```

Open `http://localhost:8080/`. Press Ctrl+C in the terminal to stop the container.

From a second terminal, check that the page, card list, and one recorded call are served.

```sh
curl -fsS -o /dev/null http://localhost:8080/
curl -fsS http://localhost:8080/Cards/cards.json
curl -fsS -o /dev/null http://localhost:8080/audio/El%20%C3%81rbol.mp3
```

In the browser, click Iniciar and check that the cards appear and recorded calls play. Try pausing, resuming, changing speed, and restarting.

Hombre is the existing default caller, including the original intro and every original card recording. The male Mexican Spanish recordings were restored from `5f221b2`, which documented local Qwen3-TTS VoiceDesign and Base generation. [Original caller generation record](https://github.com/ItsHaysus/loteria/blob/5f221b2ce38e595a8876a2fe83508ace0ea7c23a/README.md)

Traditional callers often recite humorous, rhyming verses before naming a card. The [CONADE guide to traditional Mexican games](https://historico.conade.gob.mx/eventos/autoctonos2015/paginas/autoctonos_libro.pdf), a [traditional game demonstration](https://www.youtube.com/watch?v=e782OmumlyA), and the [Revista de Literaturas Populares study “Coplas de la lotería en México”](http://rlp.culturaspopulares.org/textos/13/03-Libertad.pdf) document that style. The study records a regional oral version from Ciudad Madero, Tamaulipas; these verses vary by place, so Lotería keeps its short opener and card names while using a lively, clear pregón delivery to preserve game pacing. The card calls are mono MP3s at 24 kHz and 64 kbps.

### Generate and package synthetic callers locally

**Ajustes → Voz del juego** keeps Hombre as the default and enables Mujer, Niña, and Niño once every clip in the respective pack is available. Every voice uses Hombre's existing intro. A failed card call plays Hombre's recording of that card.

The current Mujer, Niña, and Niño packs use VoxCPM2. Each pack includes the approved preview and 54 card calls generated from the corresponding synthetic reference WAV using VoxCPM2's local Python runtime. The pack's `provenance.json` records the checkpoint, reference hash, and generation settings. [VoxCPM2 documentation](https://github.com/OpenBMB/VoxCPM)

#### Qwen3-TTS workflow

Use Python 3.12, `qwen-tts` 0.1.1, a CUDA-enabled PyTorch runtime, and FFmpeg. The generator takes local checkpoint directories and runs with Hugging Face offline mode. The review samples used VoiceDesign revision `5ecdb67327fd37bb2e042aab12ff7391903235d3` with PyTorch 2.15.0, bfloat16, SDPA, and an RTX 4080. Generation records the exact settings, seed, and WAV hash for each synthetic reference. [Qwen3-TTS inference documentation](https://github.com/QwenLM/Qwen3-TTS/blob/main/README.md)

```sh
python scripts/generate-caller-voices.py samples \
  --model /path/to/Qwen3-TTS-12Hz-1.7B-VoiceDesign \
  --revision 5ecdb67327fd37bb2e042aab12ff7391903235d3 \
  --output .caller-tts/samples
```

Audition the three WAVs with the product owner before generating packs. For each approved voice, use the matching WAV and metadata with the Qwen3-TTS 12Hz 1.7B Base checkpoint. Pass the checkpoint revision and the voice ID (`adult-woman`, `girl`, or `boy`). [Qwen3-TTS Base checkpoint](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base/tree/fd4b254389122332181a7c3db7f27e918eec64e3)

```sh
python scripts/generate-caller-voices.py pack \
  --model /path/to/Qwen3-TTS-12Hz-1.7B-Base \
  --revision fd4b254389122332181a7c3db7f27e918eec64e3 --voice adult-woman \
  --samples .caller-tts/samples --output .caller-tts/packs/adult-woman --batch-size 8
```

The pack reuses the synthetic reference to generate one MP3 per card and includes the reviewed clip as `preview.mp3`. Audition the calls for the correct Spanish names, then move the pack directory into `audio/callers/`, register the voice ID in `audio/callers.json`, and run `node tests/check-deck.mjs`. The pack's `provenance.json` records the model revisions and settings. PWA and Android packaging include validated packs alongside the Original recordings.

## Retained developer tooling

See [api/README.md](api/README.md) for the explicit developer opt-in.

For the disposable Podman-backed kind deployment with an internal fake API, see [k8s/full-stack.md](k8s/full-stack.md).
