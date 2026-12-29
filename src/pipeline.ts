import { Effect, Engine } from './wasm/signal_melt'

export const unsupported = 'This browser needs WebCodecs with H.264 encoding and decoding. Try an updated browser on HTTPS or localhost.'

export async function codecConfig() {
  if (!window.isSecureContext || !window.VideoEncoder || !window.VideoDecoder) throw Error(unsupported)
  for (const width of [1280, 640]) {
    for (const hardwareAcceleration of ['no-preference', 'prefer-software'] as const) {
      const config = {
        codec: 'avc1.42E01F', width, height: width * 9 / 16, hardwareAcceleration,
        framerate: 30, bitrate: width === 1280 ? 4_000_000 : 1_600_000,
        latencyMode: 'realtime', avc: { format: 'annexb' },
      } satisfies VideoEncoderConfig
      try {
        const [encoder, decoder] = await Promise.all([
          VideoEncoder.isConfigSupported(config),
          VideoDecoder.isConfigSupported(decoderConfig(config)),
        ])
        if (encoder.supported && decoder.supported) return config
      } catch {
        // Some platforms reject an acceleration preference outright.
      }
    }
  }
  throw Error(unsupported)
}

function decoderConfig({ codec, width, height, hardwareAcceleration }: VideoEncoderConfig): VideoDecoderConfig {
  return { codec, codedWidth: width, codedHeight: height, hardwareAcceleration, optimizeForLatency: true }
}

export class Pipeline {
  private readonly engine = new Engine()
  private readonly encoder: VideoEncoder
  private decoder!: VideoDecoder
  private readonly input = document.createElement('canvas')
  private readonly ctx = this.input.getContext('2d', { alpha: false })!
  private readonly output: CanvasRenderingContext2D
  private stopped = false
  private lastFrame = -Infinity
  private lastFailure = -Infinity
  private failures = 0

  constructor(
    private readonly config: VideoEncoderConfig,
    canvas: HTMLCanvasElement,
    private readonly onFrame: () => void,
    private readonly onRecovery: () => void,
    private readonly onFailure: (message: string) => void,
  ) {
    canvas.width = this.input.width = config.width
    canvas.height = this.input.height = config.height
    this.output = canvas.getContext('2d', { alpha: false })!
    this.encoder = new VideoEncoder({
      output: chunk => this.decode(chunk),
      error: () => this.fail('H.264 encoding failed. Restart the source to try again.'),
    })
    try {
      this.encoder.configure(config)
      this.replaceDecoder()
    } catch (error) {
      this.close()
      throw error
    }
  }

  get effect() { return this.engine.effect() }

  toggle(effect: Effect) { this.engine.toggle(effect) }

  capture(now: number, draw: (ctx: CanvasRenderingContext2D) => void) {
    if (this.stopped || now - this.lastFrame < 32 || this.encoder.encodeQueueSize >= 2) return
    this.lastFrame = now
    const timestamp = Math.round(now * 1000)
    try {
      draw(this.ctx)
      const frame = new VideoFrame(this.input, { timestamp, duration: 33333 })
      try {
        this.encoder.encode(frame, { keyFrame: this.engine.request_key(timestamp) })
      } finally {
        frame.close()
      }
    } catch {
      this.fail('Unable to capture frames. Restart the source to try again.')
    }
  }

  private decode(chunk: EncodedVideoChunk) {
    if (this.stopped) return
    const bytes = new Uint8Array(chunk.byteLength)
    chunk.copyTo(bytes)
    const before = this.effect
    const batch = this.engine.process(chunk.timestamp, chunk.type === 'key', bytes, this.decoder.decodeQueueSize)
    if (!batch) {
      if (this.effect !== before) this.onRecovery()
      return
    }
    try {
      const data = batch.take_held() ?? bytes
      for (let i = 0; i < batch.count; i++) {
        this.decoder.decode(new EncodedVideoChunk({
          type: chunk.type, timestamp: batch.timestamp + i * batch.interval, duration: batch.interval,
          data: batch.numbered(i) ?? data,
        }))
      }
    } catch {
      this.recover()
    } finally {
      batch.free()
    }
  }

  private replaceDecoder() {
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close()
    const decoder = new VideoDecoder({
      output: frame => {
        try {
          if (!this.stopped && decoder === this.decoder && this.effect !== Effect.Freeze) {
            this.output.drawImage(frame, 0, 0)
            this.onFrame()
          }
        } finally {
          frame.close()
        }
      },
      error: () => {
        if (decoder === this.decoder && !this.stopped) this.recover()
      },
    })
    this.decoder = decoder
    decoder.configure(decoderConfig(this.config))
  }

  reset() {
    this.engine.reset()
    try {
      this.replaceDecoder()
    } catch {
      this.fail(unsupported)
    }
  }

  private recover() {
    const now = performance.now()
    this.failures = now - this.lastFailure > 3000 ? 1 : this.failures + 1
    this.lastFailure = now
    if (this.failures > 3) {
      this.fail('The H.264 decoder could not recover. Restart the source to try again.')
      return
    }
    this.reset()
    if (!this.stopped) this.onRecovery()
  }

  private fail(message: string) {
    if (!this.stopped) this.onFailure(message)
  }

  close() {
    if (this.stopped) return
    this.stopped = true
    if (this.encoder.state !== 'closed') this.encoder.close()
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close()
    this.engine.free()
  }
}
