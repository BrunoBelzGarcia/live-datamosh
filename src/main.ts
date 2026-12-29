import { createIcons, ArrowLeft, Check, Download, Eye, Keyboard, Layers, Mic, MicOff, Pause, Play, Power, RotateCcw, SlidersHorizontal, SwitchCamera, Video, Waves, X, Zap } from 'lucide'
import init, { Effect } from './wasm/blurr'
import { createDemo } from './demo'
import { codecConfig, Pipeline, unsupported } from './pipeline'
import { canRecord, extension, record, Recording, stopTracks } from './recording'

const icons = { ArrowLeft, Check, Download, Eye, Keyboard, Layers, Mic, MicOff, Pause, Play, Power, RotateCcw, SlidersHorizontal, SwitchCamera, Video, Waves, X, Zap }
createIcons({ icons })

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => get<HTMLButtonElement>(id)
const canvas = get<HTMLCanvasElement>('preview')
const input = get<HTMLCanvasElement>('input')
const tuning = get('tuning')
const skipBreak = get<HTMLInputElement>('skipBreak')
const setting = (id: string) => Number(get<HTMLSelectElement>(id).value)
const feed = get<HTMLVideoElement>('cameraFeed')
const playback = get<HTMLVideoElement>('playback')
const shortcuts = get<HTMLDialogElement>('shortcuts')
const effects = { stretch: Effect.Stretch, glide: Effect.Glide, break: Effect.Break }
const effectIcons = { stretch: 'waves', glide: 'layers', break: 'pause' }
let demo: ReturnType<typeof createDemo> | undefined
let config: VideoEncoderConfig | undefined
let pipeline: Pipeline | undefined
let camera: MediaStream | undefined
let facing = 'user'
let paused = false
let busy = false
let ready = false
let mic = false
let recorder: Recording | undefined
let messageTimer = 0
let clipUrl = ''
let reviewing = false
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
  const live = !!pipeline
  const running = live && !paused && !busy && !reviewing
  const breaking = pipeline?.effect === Effect.Break
  const comparing = !!pipeline?.comparing
  recorder?.skip(breaking && skipBreak.checked)
  const recording = !!recorder && recorder.state !== 'inactive'
  const skipping = recorder?.state === 'paused'
  get('recLabel').textContent = skipping ? 'Skipping Break' : 'REC'
  get('recording').classList.toggle('skipping', skipping)
  get('launch').hidden = live || reviewing
  canvas.hidden = !live || reviewing
  canvas.classList.toggle('demo', !camera)
  input.hidden = !running || (!breaking && !comparing)
  input.classList.toggle('demo', !camera)
  input.classList.toggle('compare', comparing)
  playback.hidden = !reviewing
  get('controls').hidden = reviewing
  get('clip').hidden = !reviewing
  get('recording').hidden = !recording
  button('camera').disabled = button('demo').disabled = busy || !config
  button('stop').disabled = !live || busy
  button('stop').title = camera ? 'Stop camera (V)' : 'Stop demo (V)'
  button('stop').setAttribute('aria-label', camera ? 'Stop camera' : 'Stop demo')
  button('flip').disabled = !live || busy || !!recorder
  button('flip').title = camera ? 'Switch camera (F)' : 'Start camera (V)'
  button('flip').setAttribute('aria-label', camera ? 'Switch camera' : 'Start camera')
  setIcon('flip', camera ? 'switch-camera' : 'video')
  button('source').disabled = !live || busy || !!recorder
  setIcon('source', camera || paused || !live ? 'play' : 'pause', camera || !live ? 'Demo' : paused ? 'Resume' : 'Pause')
  button('source').title = camera ? 'Switch to demo (D)' : paused ? 'Resume demo (D)' : 'Pause demo (D)'
  for (const [id, effect] of Object.entries(effects)) {
    setIcon(id, pipeline?.effect === effect ? 'check' : effectIcons[id as keyof typeof effectIcons])
    button(id).setAttribute('aria-pressed', String(pipeline?.effect === effect))
    button(id).disabled = !running
  }
  button('clean').disabled = !running
  button('compare').disabled = !running
  button('compare').setAttribute('aria-pressed', String(comparing))
  button('burst').disabled = !running
  button('burst').setAttribute('aria-pressed', String(pipeline?.effect === Effect.Burst))
  button('settings').disabled = !live || busy
  if (!live || reviewing) showTuning(false)
  button('mic').disabled = !canRecord || !running || !!recorder
  button('mic').setAttribute('aria-pressed', String(mic))
  setIcon('mic', mic ? 'mic' : 'mic-off')
  button('record').disabled = !canRecord || !running || !ready || recorder?.state === 'inactive'
  button('record').classList.toggle('active', recording)
  button('record').querySelector('span')!.textContent = recording ? 'Stop' : 'Record'
  if (!canRecord) button('record').title = 'Canvas recording is unavailable in this browser.'
}

function onFrame() {
  if (!ready) {
    ready = true
    update()
  }
}

function stopCamera() {
  stopTracks(camera)
  camera = undefined
  feed.srcObject = null
}

function closeSource() {
  stopRecording()
  stopCamera()
  pipeline?.close()
  pipeline = undefined
  ready = false
  paused = false
  update()
}

function startSource(settings: VideoEncoderConfig) {
  ready = false
  paused = false
  pipeline?.close()
  pipeline = new Pipeline(settings, canvas, input, onFrame, recovered => {
    if (recovered) message('Decoder recovered with a fresh keyframe.', true)
    update()
  }, error => {
    closeSource()
    message(error)
  })
  configure()
}

function useDemo() {
  if (!config || busy) return
  stopCamera()
  demo ??= createDemo()
  message('')
  try {
    startSource(config)
  } catch {
    closeSource()
    message(unsupported)
  }
}

async function startCamera(switching: boolean) {
  if (!config || busy) return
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
        closeSource()
        message('Camera disconnected.', true)
      }
    }
    feed.srcObject = stream
    await feed.play()
    const portrait = feed.videoHeight > feed.videoWidth
    const format = portrait ? await codecConfig(true).catch(() => config!) : config
    if (stream !== camera) return
    startSource(format)
    message(switching && previous && previous === settings.deviceId ? 'Only one camera is available.' : '', true)
  } catch (error) {
    if (session !== generation) return
    stopCamera()
    if (switching) closeSource()
    const denied = error instanceof DOMException && error.name === 'NotAllowedError'
    message(denied ? 'Camera permission denied.' : 'Camera unavailable. Try the demo.', true)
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
  requestAnimationFrame(tick)
  if (!pipeline || paused || busy || reviewing) return
  if (!camera || feed.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    pipeline.capture(now, camera ? captureCamera : ctx => demo!(ctx, now / 1000))
  }
  if (!recorder) return
  // Canvas capture emits a frame only when the surface is updated.
  if (pipeline.effect === Effect.Break && recorder.state === 'recording') canvas.getContext('2d')!.drawImage(canvas, 0, 0)
  const elapsed = recorder.elapsed(now)
  get('time').textContent = new Date(elapsed).toISOString().slice(11, 19)
}

function stopRecording() {
  if (recorder && recorder.state !== 'inactive') {
    recorder.stop()
    update()
  }
}

function showClip(blob: Blob) {
  if (clipUrl) URL.revokeObjectURL(clipUrl)
  clipUrl = URL.createObjectURL(blob)
  playback.src = clipUrl
  playback.classList.toggle('demo', canvas.classList.contains('demo'))
  const link = get<HTMLAnchorElement>('download')
  link.href = clipUrl
  link.download = 'blurr-' + Date.now() + '.' + extension(blob.type)
  if (shortcuts.open) shortcuts.close()
  reviewing = true
  update()
  button('back').focus({ preventScroll: true })
}

function backToLive() {
  playback.pause()
  reviewing = false
  pipeline?.reset()
  update()
  button(pipeline ? 'record' : 'camera').focus({ preventScroll: true })
}

async function toggleRecording() {
  if (recorder) return stopRecording()
  const session = generation
  busy = true
  update()
  try {
    const active = await record(canvas, mic, blob => {
      if (session !== generation) return
      recorder = undefined
      if (blob) showClip(blob)
      else {
        message('Recording failed. Try again.', true)
        update()
      }
    })
    if (generation !== session) {
      active.stop()
      return
    }
    recorder = active
    get('time').textContent = '00:00:00'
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

button('camera').onclick = () => startCamera(false)
button('demo').onclick = useDemo
button('flip').onclick = () => startCamera(!!camera)
button('stop').onclick = closeSource
button('source').onclick = () => {
  if (camera) return useDemo()
  paused = !paused
  if (!paused) pipeline?.reset()
  update()
}
button('clean').onclick = () => {
  message('')
  pipeline?.reset()
  update()
}
button('burst').onclick = () => {
  pipeline?.burst(setting('duration'))
  update()
}
button('mic').onclick = () => {
  mic = !mic
  update()
}
button('record').onclick = toggleRecording
button('help').onclick = () => {
  releaseAll()
  showTuning(false)
  shortcuts.showModal()
}
button('back').onclick = backToLive

function configure() {
  pipeline?.configure(setting('amount'), setting('autoClean'))
  update()
}

function showTuning(open: boolean) {
  tuning.hidden = !open
  button('settings').setAttribute('aria-expanded', String(open))
}

button('settings').onclick = () => showTuning(tuning.hidden)
tuning.onchange = configure
document.addEventListener('pointerdown', event => {
  if (!tuning.contains(event.target as Node) && !button('settings').contains(event.target as Node)) {
    showTuning(false)
  }
})

function releaseAll() {
  pipeline?.release()
  update()
}

const pads = { ...effects, compare: undefined }
type Pad = keyof typeof pads

function perform(id: Pad, down: boolean, toggle = false) {
  if (!pipeline || (down && button(id).disabled)) return
  const effect = pads[id]
  if (effect === undefined) pipeline.compare(down)
  else if (toggle) pipeline.toggle(effect)
  else pipeline.hold(effect, down)
  update()
}

for (const id of Object.keys(pads) as Pad[]) {
  const control = button(id)
  control.onpointerdown = event => {
    if (event.button !== 0) return
    if (event.pointerType === 'touch' && id !== 'compare') return
    control.setPointerCapture(event.pointerId)
    perform(id, true)
  }
  control.onpointercancel = () => perform(id, false)
  control.onpointerup = event => {
    if (event.pointerType === 'touch' && id !== 'compare') {
      if (document.elementFromPoint(event.clientX, event.clientY)?.closest('button') === control) perform(id, true, true)
    } else {
      perform(id, false)
    }
  }
  control.onclick = event => {
    // Native keyboard and assistive clicks have no preceding pointer event.
    if (event.detail === 0) {
      perform(id, id === 'compare' ? !pipeline?.comparing : true, true)
    }
  }
}

const padKeys: Record<string, Pad> = {
  s: 'stretch', g: 'glide', b: 'break', a: 'compare',
  '1': 'glide', '2': 'stretch', '3': 'break',
}
const keys: Record<string, string> = { c: 'clean', r: 'clean', x: 'burst', f: 'flip', m: 'mic', ' ': 'record' }
window.onkeydown = event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || shortcuts.open) return
  if (reviewing) {
    if (event.key === 'Escape') backToLive()
    return
  }
  if (event.key === 'Escape' && !tuning.hidden) {
    showTuning(false)
    button('settings').focus()
    return
  }
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))) return
  if (event.key === ' ' && target instanceof HTMLButtonElement && target.matches(':focus-visible')) return
  const key = event.key.toLowerCase()
  const pad = padKeys[key]
  const id = key === 'd' ? (pipeline ? 'source' : 'demo')
    : key === 'v' ? (camera ? 'stop' : pipeline ? 'flip' : 'camera')
    : pad ?? keys[key]
  if (!id || button(id).disabled) return
  event.preventDefault()
  if (event.repeat) return
  if (document.activeElement instanceof HTMLButtonElement && document.activeElement !== button(id)) {
    document.activeElement.blur()
  }
  if (pad) perform(pad, true)
  else button(id).click()
}
window.onkeyup = event => {
  const pad = padKeys[event.key.toLowerCase()]
  if (pad) perform(pad, false)
}
window.onblur = releaseAll

function shutdown() {
  generation++
  closeSource()
  recorder = undefined
  busy = false
  mic = false
  reviewing = false
  playback.pause()
  config = undefined
  update()
}

async function start() {
  const session = generation
  try {
    const [settings] = await Promise.all([codecConfig(), init()])
    if (session !== generation) return
    config = settings
    update()
  } catch {
    message(unsupported)
  }
}

window.addEventListener('pagehide', shutdown)
window.addEventListener('pageshow', event => { if (event.persisted) void start() })
update()
requestAnimationFrame(tick)
void start()
