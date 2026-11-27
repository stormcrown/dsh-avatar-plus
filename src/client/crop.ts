/**
 * 头像裁切对话框：拖拽 + 缩放 + 圆形/方形取景，输出 512×512 PNG dataURL。\r\n * 256 是上限：聊天里最 display 128，悬停卡里用这张 256 的大图。
 * 纯 canvas 实现（不引第三方库），尺寸换算都按「取景方框 = CANVAS」做一次线性映射。
 */
import { createElement as h, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

const CANVAS = 288
/** 裁切输出尺寸：512×512（聊天显示最多 128，悬停卡按配置放大展示）。 */
const OUTPUT = 512
const ZOOM_MIN = 1
const ZOOM_MAX = 4

interface CropDialogProps {
  /** 待裁切图片的 dataURL。 */
  src: string
  /** 取景框形状（只影响预览遮罩与最终圆角提示）。 */
  shape: 'circle' | 'square'
  title: string
  onCancel: () => void
  onDone: (dataUrl: string) => void
}

export function CropDialog({ src, shape, title, onCancel, onDone }: CropDialogProps): any {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null)
  const [ready, setReady] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [error, setError] = useState('')

  // 载入图片
  useEffect(() => {
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      imgRef.current = img
      setOffset({ x: 0, y: 0 })
      setZoom(1)
      setReady(true)
    }
    img.onerror = () => { if (!cancelled) setError('图片解码失败') }
    img.src = src
    return () => { cancelled = true; img.onload = null; img.onerror = null }
  }, [src])

  // 每帧重绘
  useEffect(() => {
    const canvas = canvasRef.current
    const img = imgRef.current
    if (!canvas || !img || !ready) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const geo = geometry(img, zoom)
    ctx.clearRect(0, 0, CANVAS, CANVAS)
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, CANVAS, CANVAS)
    ctx.clip()
    const clamped = clampOffset(offset, geo)
    ctx.drawImage(img, CANVAS / 2 - geo.w / 2 + clamped.x, CANVAS / 2 - geo.h / 2 + clamped.y, geo.w, geo.h)
    ctx.restore()
  }, [ready, zoom, offset])

  /** 确认：把同一套变换按 OUTPUT/CANVAS 放大后重绘一次。 */
  const confirm = (): void => {
    const img = imgRef.current
    if (!img) return
    const k = OUTPUT / CANVAS
    const geo = geometry(img, zoom)
    const clamped = clampOffset(offset, geo)
    const out = document.createElement('canvas')
    out.width = OUTPUT
    out.height = OUTPUT
    const ctx = out.getContext('2d')
    if (!ctx) { onCancel(); return }
    ctx.drawImage(img, (CANVAS / 2 - geo.w / 2 + clamped.x) * k, (CANVAS / 2 - geo.h / 2 + clamped.y) * k, geo.w * k, geo.h * k)
    try {
      onDone(out.toDataURL('image/png'))
    } catch (err) {
      setError('导出失败：' + String(err))
    }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!ready) return
    const img = imgRef.current
    if (!img) return
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
    }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 旧浏览器 */ }
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const drag = dragRef.current
    const img = imgRef.current
    if (!drag || !img) return
    const geo = geometry(img, zoom)
    setOffset(clampOffset({
      x: drag.originX + (event.clientX - drag.startX),
      y: drag.originY + (event.clientY - drag.startY),
    }, geo))
  }
  const endDrag = (): void => { dragRef.current = null }

  return h('div', { className: 'dsh-av-modal', role: 'dialog', 'aria-modal': 'true', onClick: (e: any) => { if (e.target === e.currentTarget) onCancel() } },
    h('div', { className: 'dsh-av-modal-card' },
      h('div', { className: 'dsh-av-modal-title' }, title),
      h('div', { className: 'dsh-av-crop-stage' },
        h('canvas', {
          ref: canvasRef,
          width: CANVAS,
          height: CANVAS,
          className: 'dsh-av-crop-canvas',
          'data-shape': shape,
          onPointerDown,
          onPointerMove,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
          onPointerLeave: endDrag,
        }),
        h('div', { className: 'dsh-av-crop-mask', 'data-shape': shape }),
      ),
      h('div', { className: 'dsh-av-crop-hint' }, '拖动图片调整位置，滑块缩放；圆/方框内就是最终效果'),
      h('div', { className: 'dsh-av-crop-zoom' },
        h('input', {
          type: 'range',
          className: 'dsh-av-range',
          min: ZOOM_MIN,
          max: ZOOM_MAX,
          step: 0.01,
          value: zoom,
          onChange: (e: any) => setZoom(Number(e.target.value)),
        }),
        h('span', { className: 'dsh-av-size-val' }, zoom.toFixed(2) + '×'),
      ),
      error === '' ? null : h('div', { className: 'dsh-av-status' }, error),
      h('div', { className: 'dsh-av-crop-actions' },
        h('button', { type: 'button', className: 'dsh-av-btn', onClick: onCancel }, '取消'),
        h('button', { type: 'button', className: 'dsh-av-btn dsh-av-btn-primary', onClick: confirm, disabled: !ready }, '裁切并保存'),
      ),
    ),
  )
}

/** 图片按 cover 基线放大后的绘制尺寸（CSS 像素）。 */
function geometry(img: HTMLImageElement, zoom: number): { w: number; h: number } {
  const base = Math.max(CANVAS / img.naturalWidth, CANVAS / img.naturalHeight)
  const scale = base * zoom
  return { w: img.naturalWidth * scale, h: img.naturalHeight * scale }
}

/** 限制平移量，保证图片始终盖满取景框（不出现空白边）。 */
function clampOffset(offset: { x: number; y: number }, geo: { w: number; h: number }): { x: number; y: number } {
  const maxX = Math.max(0, (geo.w - CANVAS) / 2)
  const maxY = Math.max(0, (geo.h - CANVAS) / 2)
  return {
    x: Math.min(maxX, Math.max(-maxX, offset.x)),
    y: Math.min(maxY, Math.max(-maxY, offset.y)),
  }
}
