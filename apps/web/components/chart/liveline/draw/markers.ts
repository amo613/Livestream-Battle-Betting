import type { ChartLayout, LivelinePalette, Marker } from '../types'

/**
 * cbm addition: vertical marker lines (battle end, own trades). Drawn between
 * the line and the dot so the live dot stays on top. Labels sit at the top edge.
 */
export function drawMarkers(
  ctx: CanvasRenderingContext2D,
  layout: ChartLayout,
  palette: LivelinePalette,
  markers: Marker[],
) {
  const { w, h, pad, toX } = layout
  const left = pad.left
  const right = w - pad.right
  ctx.save()
  ctx.font = palette.labelFont
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.lineWidth = 1
  ctx.setLineDash([2, 3])
  for (const m of markers) {
    const x = toX(m.time)
    if (x < left || x > right) continue
    const color = m.color ?? palette.refLabel
    ctx.strokeStyle = color
    ctx.beginPath()
    ctx.moveTo(x, pad.top)
    ctx.lineTo(x, h - pad.bottom)
    ctx.stroke()
    if (m.label) {
      ctx.fillStyle = color
      ctx.fillText(m.label, x, 2)
    }
  }
  ctx.restore()
}
