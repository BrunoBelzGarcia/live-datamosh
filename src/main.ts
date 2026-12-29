import { createIcons, Download, Keyboard, Layers, Mic, MicOff, Pause, Play, RotateCcw, ShieldCheck, Snowflake, Square, SwitchCamera, Video, Waves, X } from 'lucide'
import init, { Effect } from './wasm/signal_melt'
import { createDemo } from './demo'
import { codecConfig, Pipeline, unsupported } from './pipeline'
import { canRecord, extension, record, stopTracks } from './recording'

const icons = { Download, Keyboard, Layers, Mic, MicOff, Pause, Play, RotateCcw, ShieldCheck, Snowflake, Square, SwitchCamera, Video, Waves, X }
createIcons({ icons })

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => get<HTMLButtonElement>(id)
const canvas = get<HTMLCanvasElement>('preview')
const feed = get<HTMLVideoElement>('cameraFeed')
const playback = get<HTMLVideoElement>('playback')
const clip = get<HTMLDialogElement>('clip')
const shortcuts = get<HTMLDialogElement>('shortcuts')
const effects = { hold: Effect.Hold, smear: Effect.Smear, freeze: Effect.Freeze }
const demo = createDemo()
let pipeline: Pipeline | undefined
let camera: MediaStream | undefined
let facing = 'user'
let paused = false
let busy = false
let ready = false
let mic = false
let recorder: MediaRecorder | undefined
let recordingAt = 0
let startTime = performance.now()
let frameCount = 0
let lastRate = startTime
let messageTimer = 0
let clipUrl = ''
let generation = 0

function message(text: string, transient = false) {
  clearTimeout(messageTimer)
  get('message').textContent = text
  if (transient) messageTimer = window.setTimeout(() => message(''), 3000)
}

function setIcon(id: string, name: string, label?: string) {
  const control = button(id)
  if (control.firstElementChild?.getAttribute('data-lucide') !== name) {
    const icon = document.createElement('i')
    icon.dataset.lucide = name
    control.firstElementChild?.replaceWith(icon)
    createIcons({ icons })
  }
  if (label) control.querySelector('span')!.textContent = label
}

function update() {
  const running = !!pipeline && !paused && !busy
  const recording = !!recorder
  button('camera').disabled = busy || (recording && !camera) || !pipeline
  button('demo').disabled = busy || recording || !pipeline
  button('flip').hidden = !camera
  button('flip').disabled = busy || recording
  setIcon('camera', camera ? 'square' : 'video', camera ? 'Stop camera' : 'Start camera')
  setIcon('demo', camera || paused ? 'play' : 'pause', paused ? 'Play demo' : 'Demo')
  button('demo').setAttribute('aria-label', camera ? 'Switch to demo' : paused ? 'Play demo' : 'Pause demo')
  for (const [id, effect] of Object.entries(effects)) {
    button(id).setAttribute('aria-pressed', String(pipeline?.effect === effect))
    button(id).disabled = !running
  }
  button('reset').disabled = !running
  button('mic').disabled = !canRecord || !running || recording
  button('mic').setAttribute('aria-pressed', String(mic))
  setIcon('mic', mic ? 'mic' : 'mic-off')
  button('record').disabled = !canRecord || !running || !ready
  button('record').classList.toggle('active', recording)
  button('record').querySelector('span')!.textContent = recording ? 'Stop' : 'Record'
  if (!canRecord) button('record').title = 'Canvas recording is unavailable in this browser.'
  get('source').textContent = recording ? 'REC' : camera ? 'CAM' : paused ? 'PAUSED' : 'DEMO'
  get('source').classList.toggle('recording', recording)
}

function onFrame() {
  if (!ready) {
    ready = true
    update()
  }
  frameCount++
}

function stopCamera() {
  stopTracks(camera)
  camera = undefined
  feed.srcObject = null
}

function useDemo() {
  stopRecording()
  stopCamera()
  paused = false
  ready = false
  startTime = performance.now()
  pipeline?.reset()
  update()
}

async function startCamera(switching: boolean) {
  if (!navigator.mediaDevices?.getUserMedia) {
    message('Camera access requires HTTPS or localhost.', true)
    return
  }
  const session = generation
  busy = true
  update()
  message('Waiting for camera…')
  const target = switching && facing === 'user' ? 'environment' : 'user'
  const previous = camera?.getVideoTracks()[0].getSettings().deviceId
  stopCamera()
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: switching ? { exact: target } : { ideal: target }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    }).catch(error => {
      if (!previous || session !== generation || error.name !== 'OverconstrainedError') throw error
      return navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: previous } }, audio: false })
    })
    if (session !== generation) {
      stopTracks(stream)
      return
    }
    camera = stream
    const track = stream.getVideoTracks()[0]
    const settings = track.getSettings()
    facing = settings.facingMode ?? target
    track.onended = () => {
      if (stream === camera) {
        useDemo()
        message('Camera disconnected. Playing demo.', true)
      }
    }
    feed.srcObject = stream
    await feed.play()
    if (stream !== camera) return
    paused = false
    ready = false
    startTime = performance.now()
    pipeline?.reset()
    message(switching && previous && previous === settings.deviceId ? 'Only one camera is available.' : '', true)
  } catch (error) {
    if (session !== generation) return
    useDemo()
    const denied = error instanceof DOMException && error.name === 'NotAllowedError'
    message(denied ? 'Camera permission denied. Playing demo.' : 'Camera unavailable. Playing demo.', true)
  } finally {
    if (session === generation) {
      busy = false
      update()
    }
  }
}

function captureCamera(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas
  const scale = Math.max(width / feed.videoWidth, height / feed.videoHeight)
  const w = feed.videoWidth * scale
  const h = feed.videoHeight * scale
  ctx.save()
  if (facing === 'user') {
    ctx.translate(width, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(feed, (width - w) / 2, (height - h) / 2, w, h)
  ctx.restore()
}

function tick(now: number) {
  if (!pipeline) return
  requestAnimationFrame(tick)
  if (paused || busy) return
  if (!camera || feed.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    pipeline.capture(now, camera ? captureCamera : ctx => demo(ctx, now / 1000))
  }
  // Canvas capture emits a frame only when the surface is updated.
  if (recorder && pipeline.effect === Effect.Freeze) {
    canvas.getContext('2d')!.drawImage(canvas, 0, 0)
  }
  const elapsed = Math.max(0, now - (recorder ? recordingAt : startTime))
  get('time').textContent = new Date(elapsed).toISOString().slice(11, 19)
  if (now - lastRate >= 1000) {
    get('rate').textContent = Math.round(frameCount * 1000 / (now - lastRate)) + ' FPS'
    lastRate = now
    frameCount = 0
  }
}

function stopRecording() {
  if (recorder && recorder.state !== 'inactive') recorder.stop()
}

async function toggleRecording() {
  if (recorder) {
    stopRecording()
    return
  }
  const session = generation
  busy = true
  update()
  try {
    const active = await record(canvas, mic, blob => {
      if (session !== generation) return
      recorder = undefined
      update()
      if (!blob) {
        message('Recording failed. Try again.', true)
        return
      }
      if (clipUrl) URL.revokeObjectURL(clipUrl)
      clipUrl = URL.createObjectURL(blob)
      playback.src = clipUrl
      const link = get<HTMLAnchorElement>('download')
      link.href = clipUrl
      link.download = 'signal-melt-' + Date.now() + '.' + extension(blob.type)
      if (shortcuts.open) shortcuts.close()
      clip.showModal()
    })
    if (generation !== session) {
      active.stop()
      return
    }
    recorder = active
    recordingAt = performance.now()
    message('')
  } catch {
    if (session === generation) message(mic ? 'Unable to record audio. Check microphone access or switch the mic off.' : 'Unable to start recording.', true)
  } finally {
    if (session === generation) {
      busy = false
      update()
    }
  }
}

button('camera').onclick = () => camera ? useDemo() : startCamera(false)
button('flip').onclick = () => startCamera(true)
button('demo').onclick = () => {
  if (camera) return useDemo()
  paused = !paused
  if (!paused) pipeline?.reset()
  update()
}
for (const [id, effect] of Object.entries(effects)) {
  button(id).onclick = () => {
    pipeline?.toggle(effect)
    update()
  }
}
button('reset').onclick = () => {
  message('')
  pipeline?.reset()
  update()
}
button('mic').onclick = () => {
  mic = !mic
  update()
}
button('record').onclick = toggleRecording
button('help').onclick = () => shortcuts.showModal()
clip.onclose = () => playback.pause()
const keys: Record<string, string> = { '1': 'hold', '2': 'smear', '3': 'freeze', r: 'reset', c: 'camera', d: 'demo', f: 'flip', m: 'mic', ' ': 'record' }
window.onkeydown = event => {
  if (event.ctrlKey || event.metaKey || event.altKey || shortcuts.open || clip.open) return
  if (event.key === ' ' && event.target instanceof HTMLButtonElement && event.target.matches(':focus-visible')) return
  const id = keys[event.key.toLowerCase()]
  if (!id || button(id).disabled || button(id).hidden) return
  event.preventDefault()
  if (!event.repeat) button(id).click()
}

function shutdown() {
  generation++
  stopRecording()
  recorder = undefined
  stopCamera()
  pipeline?.close()
  pipeline = undefined
  ready = false
  paused = false
  mic = false
  busy = false
  update()
}

async function start() {
  const session = generation
  try {
    const [config] = await Promise.all([codecConfig(), init()])
    if (session !== generation) return
    pipeline = new Pipeline(config, canvas, onFrame, () => {
      message('Decoder recovered with a fresh keyframe.', true)
      update()
    }, error => {
      shutdown()
      message(error)
    })
    get('format').textContent = config.height + 'P  ·  H.264'
    update()
    requestAnimationFrame(tick)
  } catch {
    message(unsupported)
  }
}

window.addEventListener('pagehide', shutdown)
window.addEventListener('pageshow', event => { if (event.persisted) void start() })
update()
void start()
