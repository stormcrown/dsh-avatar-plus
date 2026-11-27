/**
 * 头像悬停卡：鼠标在头像上停 3 秒，弹出一张浮框，显示大图 + 名字。
 *
 * 只用一次性 setTimeout（不是定时任务），离开头像 / 滚动 / 点击就收掉。
 */
import { getSettings } from './state.js'

export interface HoverCardData {
  src: string
  name: string
  /** 头像框形状。 */
  shape?: 'circle' | 'square'
}

/** 触发悬停卡需要的停留时间（ms）。 */
export const HOVER_DELAY = 3000
/** 卡片尺寸与边距。 */
/** 悬停卡里的大图尺寸（用 256×256 原图显示，清晰）。 */
export const CARD_SIZE = 192
export const CARD_MARGIN = 8

/**
 * 算浮框位置：优先放在目标右侧，右边放不下就放左侧；垂直居中对齐，再夹进视口。
 * 纯函数，方便单测。
 */
export function computeCardPosition(
  target: { left: number; top: number; width: number; height: number },
  card: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const gap = 10
  let left = target.left + target.width + gap
  if (left + card.width + CARD_MARGIN > viewport.width) {
    left = target.left - gap - card.width
  }
  if (left < CARD_MARGIN) left = CARD_MARGIN
  if (left + card.width + CARD_MARGIN > viewport.width) left = Math.max(CARD_MARGIN, viewport.width - card.width - CARD_MARGIN)

  let top = target.top + target.height / 2 - card.height / 2
  if (top < CARD_MARGIN) top = CARD_MARGIN
  if (top + card.height + CARD_MARGIN > viewport.height) top = Math.max(CARD_MARGIN, viewport.height - card.height - CARD_MARGIN)
  return { left: Math.round(left), top: Math.round(top) }
}

interface CardHandle {
  dispose: () => void
}

let card: HTMLElement | null = null
let cardImage: HTMLImageElement | null = null
let cardName: HTMLElement | null = null
let hideTimer = 0
let activeHost: HTMLElement | null = null

function ensureCard(): HTMLElement {
  if (card !== null) return card
  const box = document.createElement('div')
  box.className = 'dsh-av-hovercard'
  box.style.display = 'none'
  const image = document.createElement('img')
  image.className = 'dsh-av-hovercard-img'
  image.alt = ''
  const label = document.createElement('div')
  label.className = 'dsh-av-hovercard-name'
  box.append(image, label)
  document.body.appendChild(box)
  card = box
  cardImage = image
  cardName = label
  box.addEventListener('pointerenter', () => { if (hideTimer !== 0) { window.clearTimeout(hideTimer); hideTimer = 0 } })
  box.addEventListener('pointerleave', () => { hideCard() })
  return box
}

/** 收掉浮框（幂等）。 */
export function hideCard(): void {
  if (hideTimer !== 0) { window.clearTimeout(hideTimer); hideTimer = 0 }
  if (card !== null) card.style.display = 'none'
  activeHost = null
}

/** 卡片大图边长：读设置里的 hover.size（96–320），没配就用默认 192。 */
function cardSize(): number {
  const raw = getSettings().hover?.size
  return typeof raw === 'number' && raw >= 48 ? raw : CARD_SIZE
}

function showCard(host: HTMLElement, data: HoverCardData): void {
  const box = ensureCard()
  const size = cardSize()
  if (cardImage !== null) {
    cardImage.src = data.src
    cardImage.style.width = size + 'px'
    cardImage.style.height = size + 'px'
    cardImage.style.borderRadius = data.shape === 'square' ? '10px' : '50%'
  }
  if (cardName !== null) {
    cardName.textContent = data.name
    cardName.style.maxWidth = size + 'px'
  }
  box.style.display = 'block'
  const rect = host.getBoundingClientRect()
  const position = computeCardPosition(
    { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    { width: box.offsetWidth, height: box.offsetHeight },
    { width: window.innerWidth, height: window.innerHeight },
  )
  box.style.left = position.left + 'px'
  box.style.top = position.top + 'px'
  activeHost = host
}

/**
 * 给某个头像挂「停 3 秒弹大图」。
 * @returns 取消用的句柄（元素被删时调用即可）
 */
export function attachHoverCard(host: HTMLElement, read: () => HoverCardData | null): CardHandle {
  let timer = 0
  const clear = (): void => {
    if (timer !== 0) { window.clearTimeout(timer); timer = 0 }
  }
  const onEnter = (): void => {
    clear()
    timer = window.setTimeout(() => {
      timer = 0
      const data = read()
      if (data === null || data.src === '') return
      if (!host.isConnected) return
      showCard(host, data)
    }, HOVER_DELAY)
  }
  const onLeave = (): void => {
    clear()
    if (activeHost === host) {
      // 给鼠标挪到浮框上留一点时间
      if (hideTimer !== 0) window.clearTimeout(hideTimer)
      hideTimer = window.setTimeout(() => { hideTimer = 0; hideCard() }, 160)
    }
  }
  const onScroll = (): void => { clear(); if (activeHost === host) hideCard() }

  host.addEventListener('pointerenter', onEnter)
  host.addEventListener('pointerleave', onLeave)
  host.addEventListener('pointerdown', () => { clear(); hideCard() })
  window.addEventListener('scroll', onScroll, true)

  return {
    dispose: () => {
      clear()
      host.removeEventListener('pointerenter', onEnter)
      host.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('scroll', onScroll, true)
      if (activeHost === host) hideCard()
    },
  }
}
