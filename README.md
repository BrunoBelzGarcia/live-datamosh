# blurr

[Open Live Camera](https://brunobelzgarcia.github.io/live-datamosh/) · Requires GitHub Pages to be enabled for this private repository.

A live H.264 datamosh camera. Select **Start camera** to use a webcam or **Try demo** to animate the lake. The power button stops the source and returns to the viewfinder. Video and audio stay on your device.

| Control | Shortcut | Action |
| --- | --- | --- |
| Stretch | S | Repeat each incoming delta four times by default |
| Glide | G | Replay the last usable delta on each new frame |
| Break | B | Hold the processed picture with a faint live overlay |
| Clean | C | Clear effects, replace the decoder and request a keyframe |
| Burst | X | Trigger a short Stretch |
| Compare | A | Hold to see the clean feed during processing |
| Camera / Flip | V / F | Start or stop the camera, or switch facing direction |
| Demo | D | Return to the demo or pause and resume it |
| Mic | M | Opt in to audio for the next recording |
| Record | Space | Start or stop recording, then play or download the clip |
| Back to live | Esc | Return from playback to the preview |

Hold S, G or B or their mouse buttons. Break takes priority over Glide, then Stretch. Releasing a key restores the highest-priority effect still held. On touchscreens, tap to toggle one effect at a time. A new manual effect cancels Burst. Clean clears the held controls and restores the picture on the next keyframe.

The settings button controls Stretch (2–6 passes, limited by available decoder capacity), Burst duration (100 ms–2 s) and Auto-clean (off by default). Auto-clean counts continuous time across effects. Skip Break while recording defaults to on and pauses audio and video together. Turn it off to record the held image with continuous audio. The live overlay and Compare are preview-only.

## Setup

Use Node.js 22.12+ with npm and stable Rust with Cargo. Install the matching wasm-bindgen CLI once.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.131 --locked
npm ci
npm run dev
```

Open the localhost URL printed by Vite. Run `npm run build` to compile the Rust engine, generate the WebAssembly bindings, check TypeScript and bundle the site. Use `npm run preview` to test the bundle. Publish the contents of `dist/` to any HTTPS static host, including a subdirectory. Serve `.wasm` as `application/wasm`.

```sh
cargo fmt --manifest-path engine/Cargo.toml --check
cargo clippy --manifest-path engine/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path engine/Cargo.toml
```

The [Pages workflow](.github/workflows/pages.yml) builds `main` for `/live-datamosh/`. On a plan that supports private Pages, select **Settings → Pages → Build and deployment → Source → GitHub Actions**, then run **Actions → Camera Pages → Run workflow**. Without Pages the workflow builds the artifact and skips deployment.

## Browser support

Tested in Chrome 159 on Windows. The app checks both WebCodecs directions for H.264 Constrained Baseline at 720p, then 360p. Support and glitch behavior depend on the browser and device codec. Some decoders reject repeated predictions and trigger a fresh keyframe. Recording requires canvas capture and MediaRecorder. The filename follows the recorder's actual container. Portrait cameras use a vertical canvas where supported. On narrow screens the demo shows a center crop of the full widescreen recording.

## How it works

[TypeScript](src/pipeline.ts) draws the camera or [procedural demo](src/demo.ts) into a capture canvas. WebCodecs encodes Annex B H.264. The [Rust engine](engine/src/lib.rs) decides which chunks to drop, repeat or replace and assigns increasing timestamps. For progressive Baseline streams with picture order type 2, [slice numbering](engine/src/avc.rs) keeps repeated predictions decodable on stricter implementations.

The encoder admits two queued frames and the decoder gets up to six queued chunks. Clean discards stale encoder output and waits for a fresh keyframe. Decoded frames are drawn to the preview and closed promptly. [Recording](src/recording.ts) captures that canvas with optional microphone audio.

## References

[Supermosh Live](https://github.com/supermosh/supermosh.github.io/blob/main/src/v3/Live.tsx) informed the live pipeline. [H.264 Datamoshing](https://github.com/mwolski16/datamosh), [Mosh TOP](https://github.com/ericsouther-source/mosh-top), [Datamosher-Pro](https://github.com/Akascape/Datamosher-Pro) and [FFglitch scripts](https://github.com/ramiropolla/ffglitch-scripts) provided comparisons for prediction replay and recovery. [glitcher](https://github.com/noisefactorllc/glitcher), [Glitch Art Maker](https://github.com/Yuyz0112/glitch-art-maker) and [Temporalis](https://github.com/positlabs/temporalis) informed camera and export controls. The implementation, artwork and layout are original. No reference code or assets were reused. Icons are from [Lucide](https://lucide.dev/license).
