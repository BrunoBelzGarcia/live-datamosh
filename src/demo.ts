// A low-resolution landscape with independent motion in the sky, water and foreground.
export function createDemo() {
  const scene = document.createElement('canvas')
  scene.width = 720
  scene.height = 360
  const ctx = scene.getContext('2d')!
  const sky = document.createElement('canvas')
  sky.width = scene.width
  sky.height = scene.height
  const paint = sky.getContext('2d')!
  let seed = 481
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }

  function gradient(top: number, bottom: number, colors: string[]) {
    const fill = paint.createLinearGradient(0, top, 0, bottom)
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color))
    paint.fillStyle = fill
    paint.fillRect(0, top, sky.width, bottom - top)
  }

  gradient(0, 226, ['#312659', '#97518d', '#f66e78', '#ff995a', '#ffcc7d'])
  for (let i = 0; i < 180; i++) {
    paint.fillStyle = '#fff2c3'
    paint.globalAlpha = 0.2 + random() * 0.8
    paint.fillRect(Math.floor(random() * 720), Math.floor(random() * 110), 1, 1)
  }
  paint.globalAlpha = 1
  const glow = paint.createRadialGradient(360, 141, 38, 360, 141, 163)
  glow.addColorStop(0, '#fff0a5ad')
  glow.addColorStop(1, '#ff804300')
  paint.fillStyle = glow
  paint.fillRect(0, 0, 720, 226)
  for (let i = 0; i < 28; i++) {
    const x = random() * 850 - 100
    const y = random() * 156 + 24
    const width = 28 + random() * 110
    for (let line = 0; line < 12; line++) {
      paint.fillStyle = line < 9 ? '#832c6550' : '#ffad8270'
      paint.fillRect(Math.floor(x + random() * 34), Math.floor(y + line), Math.floor(width * random()), 1)
    }
  }

  const sun = paint.createLinearGradient(0, 77, 0, 209)
  sun.addColorStop(0, '#fff6b2')
  sun.addColorStop(0.65, '#ffdb76')
  sun.addColorStop(1, '#ff8753')
  paint.fillStyle = sun
  for (let y = -65; y <= 65; y++) {
    if ([9, 21, 33, 44, 54].some((gap, index) => y >= gap && y <= gap + index)) continue
    const half = Math.round(Math.sqrt(65 ** 2 - y ** 2))
    paint.fillRect(360 - half, 141 + y, half * 2, 1)
  }

  function ridge(peaks: number[], color: string, highlight: string, roughness: number) {
    let noise = 0
    let last = peaks[0]
    for (let x = 0; x < 720; x++) {
      const index = Math.floor(x / 40)
      const slope = peaks[index + 1] - peaks[index]
      noise = noise * 0.88 + (random() - 0.5) * roughness
      const y = Math.round(peaks[index] + slope * (x % 40) / 40 + noise)
      paint.fillStyle = color
      paint.fillRect(x, y, 1, 226 - y)
      if ((x < 360 ? slope > 0 : slope < 0) && y > last) {
        paint.fillStyle = highlight
        paint.fillRect(x, y, 1, Math.round((y - last) * (2 + random() * 5)))
      }
      last = y
    }
  }
  ridge([130, 152, 144, 160, 151, 181, 162, 178, 199, 211, 197, 172, 185, 143, 156, 121, 140, 113, 156], '#b34c75', '#ff8977', 3)
  ridge([112, 117, 131, 96, 147, 173, 148, 192, 210, 216, 210, 202, 174, 160, 134, 164, 125, 153, 138], '#643369', '#bd5073', 5)
  ridge([132, 159, 175, 169, 189, 197, 209, 218, 222, 226, 224, 217, 215, 198, 176, 161, 170, 148, 120], '#352555', '#72376c', 3)
  gradient(226, 360, ['#f47e72', '#a25285', '#50346f', '#221f49'])

  const ripples = Array.from({ length: 1500 }, () => ({
    x: random() * 720, y: 226 + random() * 134, length: 1 + random() * 25,
    phase: random() * 6, light: random() > 0.45,
  }))
  const trees = Array.from({ length: 95 }, (_, i) => {
    const x = i * 8 + random() * 6
    const edge = Math.abs(x - 360) / 360
    const base = 375 - edge ** 3 * 85 + random() * 9
    return { x, base, height: (random() * 140 + 18) * edge ** 3 }
  })

  function pine(x: number, base: number, height: number) {
    const top = Math.round(base - height)
    for (let y = 0; y < height; y++) {
      const width = Math.floor(y * (0.11 + 0.08 * Math.cos(y * 0.56)) + random() * 3)
      ctx.fillRect(Math.floor(x - width), top + y, width * 2 + 1, 1)
    }
    ctx.fillRect(Math.floor(x - 2), top, 4, 360 - top)
  }

  return (target: CanvasRenderingContext2D, seconds: number) => {
    ctx.drawImage(sky, 0, 0)
    for (const ripple of ripples) {
      const { x, y, length, phase, light } = ripple
      const offset = Math.sin(seconds * 2 + phase)
      const bright = Math.abs(x - 360) < (y - 218) * (0.45 + offset * 0.36)
      ctx.fillStyle = bright ? (light ? '#ffdd83' : '#ff975a') : (light ? '#ff987b61' : '#321f546e')
      ctx.fillRect(Math.floor(x + offset * 6), Math.floor(y), Math.floor(length * (1 + 0.5 * offset)), y > 300 ? 2 : 1)
    }
    ctx.fillStyle = '#14132d'
    for (let i = 0; i < 9; i++) {
      const x = Math.round((seconds * 28 + i * 31) % 800) - 40
      const y = Math.round(100 + Math.cos(seconds + i) * 14 + Math.sin(i * 12) * 32)
      const flap = Math.sin(seconds * 7 + i)
      for (let j = -7; j <= 7; j++) {
        ctx.fillRect(x + j, y + Math.round(Math.abs(j) * flap * 0.65 - j * j / 15), 1, 2)
      }
    }
    seed = 24
    for (const tree of trees) pine(tree.x, tree.base, tree.height)
    pine(63, 318, 231)
    pine(639, 324, 196)
    pine(674, 300, 257)
    target.imageSmoothingEnabled = false
    target.drawImage(scene, Math.round(40 + Math.sin(seconds * 0.75) * 39), 0, 640, 360, 0, 0, target.canvas.width, target.canvas.height)
  }
}
