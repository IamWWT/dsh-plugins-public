export function paintSunsetOcean(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
  const horizon = h * .46
  const sky = ctx.createLinearGradient(0, 0, 0, h)
  for (const [stop, color] of [[0, '#315d99'], [.24, '#7196ba'], [.39, '#c1c9d3'], [.455, '#edc0a4'], [.47, '#6798bb'], [.65, '#285a89'], [1, '#0b2b50']] as const) sky.addColorStop(stop, color)
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h)
  const sx = w * .76, sy = horizon - h * .045, r = Math.min(w, h) * .038
  const halo = ctx.createRadialGradient(sx, sy, r * .3, sx, sy, h * .3)
  halo.addColorStop(0, 'rgba(255,223,167,.42)'); halo.addColorStop(1, 'rgba(255,204,165,0)')
  ctx.fillStyle = halo; ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = 'rgba(255,226,178,.85)'; ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill()
  for (let row = 0; row < 48; row++) {
    const depth = row / 48, y = horizon + (h - horizon) * depth ** 1.65
    ctx.beginPath()
    for (let x = 0; x <= w + 12; x += 12) {
      const dy = Math.sin(x * .007 + t * .22 + row * 1.9) * (.4 + depth * 7)
        + Math.sin(x * .017 - t * .16 + row) * depth * 2
      if (x === 0) ctx.moveTo(x, y + dy); else ctx.lineTo(x, y + dy)
    }
    ctx.strokeStyle = `rgba(170,205,236,${.035 + depth * .06})`; ctx.lineWidth = .6 + depth * 1.1; ctx.stroke()
    const glint = (.5 + .5 * Math.sin(row * 2.4 + t * .26))
    const span = w * (.008 + depth * .1) * (.4 + glint)
    const center = sx + Math.sin(row * 1.4 + t * .15) * span * .3
    ctx.strokeStyle = `rgba(255,213,163,${(.1 + glint * .13) * (1 - depth * .65)})`
    ctx.beginPath(); ctx.moveTo(center - span, y); ctx.lineTo(center + span, y); ctx.stroke()
  }
}

export function paintForest(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, h)
  sky.addColorStop(0, '#344f3d'); sky.addColorStop(.45, '#71826a'); sky.addColorStop(1, '#142c22')
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h)
  const light = ctx.createRadialGradient(w * .66, h * .15, 0, w * .66, h * .15, Math.max(w, h) * .7)
  light.addColorStop(0, 'rgba(218,215,157,.24)'); light.addColorStop(1, 'rgba(172,195,154,0)')
  ctx.fillStyle = light; ctx.fillRect(0, 0, w, h)
  for (const [layer, color] of [[0, '#536c53'], [1, '#385c43'], [2, '#244735'], [3, '#173729']] as const) {
    const count = 16 + layer * 3, base = h * (.66 + layer * .105)
    for (let i = 0; i < count; i++) {
      const noise = .5 + .5 * Math.sin(i * 7.13 + layer * 5.4)
      const x = (i + .15 + noise * .6) / count * w
      const tall = h * (.13 + noise * .18 + layer * .035), wide = tall * (.13 + noise * .07)
      ctx.fillStyle = color; ctx.fillRect(x - wide * .07, base - tall, wide * .14, h - base + tall)
      for (let branch = 0; branch < 7; branch++) {
        const d = branch / 7, y = base - tall + tall * d * .8, spread = wide * (.15 + d)
        ctx.beginPath(); ctx.moveTo(x, y - tall * .14)
        ctx.lineTo(x - spread, y + tall * .18); ctx.lineTo(x - spread * .2, y + tall * .12)
        ctx.lineTo(x, y + tall * .2); ctx.lineTo(x + spread, y + tall * .18)
        ctx.fill()
      }
    }
    const mist = ctx.createLinearGradient(0, base - h * .08, 0, base + h * .12)
    mist.addColorStop(0, 'rgba(156,181,146,0)'); mist.addColorStop(.5, layer < 2 ? 'rgba(156,181,146,.13)' : 'rgba(80,119,85,.05)'); mist.addColorStop(1, 'rgba(156,181,146,0)')
    ctx.fillStyle = mist; ctx.fillRect(0, base - h * .08, w, h * .2)
  }
}
