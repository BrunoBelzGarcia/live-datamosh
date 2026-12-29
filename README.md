# Signal Melt

A live H.264 datamosh camera. The animated lake demo starts automatically. Select **Start camera** to use a webcam. **Stop camera** releases the stream and returns to the demo. Video and audio stay on your device.

| Control | Shortcut | Action |
| --- | --- | --- |
| Hold | 1 | Save the next delta and replay it twice per input frame |
| Smear | 2 | Send each incoming delta up to three times |
| Freeze | 3 | Keep capturing while withholding chunks. Release to resume prediction against the frozen image |
| Reset | R | Clear the effect, replace the decoder and request a keyframe |
| Camera / Flip | C / F | Start or stop the camera, or switch facing direction |
| Demo | D | Return to the demo or pause and resume it |
| Mic | M | Opt in to audio for the next recording |
| Record | Space | Start or stop recording, then play or download the clip |

Tap an active effect again to release it. Move the camera or a subject to give the encoder motion to replay. Reset restores the picture immediately on the next keyframe.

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

## Browser support

Tested in Chrome 159 on Windows. The app checks both WebCodecs directions for H.264 Constrained Baseline at 720p, then 360p. Support and glitch behavior depend on the browser and device codec. Some decoders reject repeated predictions and trigger a fresh keyframe. Recording requires canvas capture and MediaRecorder. The filename follows the recorder's actual container. On narrow screens the preview shows a center crop of the full widescreen recording.

## How it works

[TypeScript](src/pipeline.ts) draws the camera or [procedural demo](src/demo.ts) into a capture canvas. WebCodecs encodes Annex B H.264. The [Rust engine](engine/src/lib.rs) decides which chunks to drop, repeat or replace and assigns increasing timestamps. For progressive Baseline streams with picture order type 2, [slice numbering](engine/src/avc.rs) keeps repeated predictions decodable on stricter implementations.

The encoder admits two queued frames and the decoder gets up to six queued chunks. Reset discards stale encoder output and waits for a fresh keyframe. Decoded frames are drawn to the preview and closed promptly. [Recording](src/recording.ts) captures that canvas with optional microphone audio.

## References

[Supermosh Live](https://github.com/supermosh/supermosh.github.io/blob/main/src/v3/Live.tsx) informed the live pipeline. [H.264 Datamoshing](https://github.com/mwolski16/datamosh), [Mosh TOP](https://github.com/ericsouther-source/mosh-top), [Datamosher-Pro](https://github.com/Akascape/Datamosher-Pro) and [FFglitch scripts](https://github.com/ramiropolla/ffglitch-scripts) provided comparisons for prediction replay and recovery. [glitcher](https://github.com/noisefactorllc/glitcher), [Glitch Art Maker](https://github.com/Yuyz0112/glitch-art-maker) and [Temporalis](https://github.com/positlabs/temporalis) informed camera and export controls. The implementation, artwork and layout are original. No reference code or assets were reused. Icons are from [Lucide](https://lucide.dev/license).
