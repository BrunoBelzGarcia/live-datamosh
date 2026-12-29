export const canRecord = typeof MediaRecorder !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype

export function stopTracks(stream?: MediaStream) {
  stream?.getTracks().forEach(track => track.stop())
}

// Pause the shared audio/video recorder so both tracks omit the same interval.
export class Recording {
  private start = performance.now()
  private pausedAt?: number

  constructor(private recorder: MediaRecorder) {}

  get state() { return this.recorder.state }

  skip(active: boolean) {
    if (active && this.state === 'recording') {
      this.recorder.pause()
      this.pausedAt = performance.now()
    } else if (!active && this.state === 'paused' && this.pausedAt !== undefined) {
      this.recorder.resume()
      this.start += performance.now() - this.pausedAt
      this.pausedAt = undefined
    }
  }

  elapsed(now: number) {
    return Math.max(0, (this.pausedAt ?? now) - this.start)
  }

  stop() { this.recorder.stop() }
}

export async function record(canvas: HTMLCanvasElement, audio: boolean, done: (clip?: Blob) => void) {
  const stream = canvas.captureStream(30)
  try {
    if (audio) {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
      mic.getAudioTracks().forEach(track => stream.addTrack(track))
    }
    const types = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    const mimeType = types.find(type => MediaRecorder.isTypeSupported(type))
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {})
    const chunks: Blob[] = []
    let failed = false
    recorder.onerror = () => { failed = true }
    recorder.ondataavailable = event => {
      if (event.data.size) chunks.push(event.data)
    }
    recorder.onstop = () => {
      stopTracks(stream)
      const type = chunks[0]?.type || recorder.mimeType
      done(failed || !chunks.length ? undefined : new Blob(chunks, { type }))
    }
    recorder.start(1000)
    return new Recording(recorder)
  } catch (error) {
    stopTracks(stream)
    throw error
  }
}

export function extension(type: string) {
  switch (type.split(';')[0].toLowerCase()) {
    case 'video/mp4': return 'mp4'
    case 'video/webm': return 'webm'
    case 'video/ogg': return 'ogv'
    case 'video/x-matroska': return 'mkv'
    default: return 'bin'
  }
}
