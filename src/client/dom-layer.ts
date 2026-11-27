/**
 * 头像 DOM 层：MutationObserver 驱动的增量装饰层（唯一职责：把头像贴到聊天行上）。
 *
 * - 用户头像：每条 user/steering 行 → 右外侧；
 * - AI 头像：按轮次分组，挂该轮「最后一条有正文的 assistant-step」左侧（轮次开始时只有第一条，
 *   后续步骤出现即后移，整轮结束停在最终回答上）——一轮只有一个。
 * 随「启用」开关装卸；停用或隐藏时清空包裹层（不留空框）。
 * 会话级头像：图片 URL 带 `session=<当前会话 id>`，由 Host 决定返回哪张图。
 */
import { avatarSrc, effectiveKind, getSettings, hasAvatar } from './state.js'
import { attachHoverCard } from './hover-card.js'
import { nameColorFor, onThemeChange } from './palette.js'
import { clampSize } from '../pure/settings.js'
import type { AvatarKind } from '../pure/avatars.js'

const ROW_SELECTOR = '[data-chat-flow-kind]'
const USER_ROW_SELECTOR = '[data-chat-flow-kind="user"],[data-chat-flow-kind="steering"]'
const AI_ROW_SELECTOR = '[data-chat-flow-kind="assistant-step"]'
const USER_KINDS = new Set(['user', 'steering'])

const WRAP: Record<AvatarKind, string> = { ai: 'dsh-av-aiavatar', user: 'dsh-av-useravatar' }
const IMG = 'dsh-av-avatar'
const DEBOUNCE_MS = 300

let observer: MutationObserver | null = null
let unsubTheme: (() => void) | null = null
let timer: number | null = null
let active = false

// ── 生命周期 ──
export function startLayer(): void {
  if (active) return
  active = true
  observer = new MutationObserver(() => { scheduleProcessRows() })
  observer.observe(document.body, { childList: true, subtree: true })
  scheduleProcessRows()
}

export function stopLayer(): void {
  if (!active) return
  active = false
  observer?.disconnect()
  observer = null
  if (timer !== null) { window.clearTimeout(timer); timer = null }
  document.querySelectorAll(`.${WRAP.ai}, .${WRAP.user}`).forEach((wrap) => wrap.remove())
}

export function scheduleProcessRows(): void {
  if (!active || timer !== null) return
  timer = window.setTimeout(() => {
    timer = null
    decorate('user', Array.from(document.querySelectorAll<HTMLElement>(USER_ROW_SELECTOR)))
    decorate('ai', answerRows())
  }, DEBOUNCE_MS)
}

/**
 * 把某一侧的头像贴到给定行上；不在目标集合里的同类包裹层一律清掉
 * （覆盖「关掉显示」「换过目标行」「React 重建了行」三种残留）。
 */
/** 这一侧该显示的名字。 */
function displayNameFor(kind: AvatarKind): string {
  const names = getSettings().names
  if (kind === 'ai') {
    const session = document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') ?? ''
    return (session !== '' ? names.sessions[session] : '') || names.ai || '主 AI'
  }
  return names.user || '我'
}

/** 头像下面挂一个小名字（颜色跟群聊页同一套规则：默认取它自己的气泡色）。 */
function applyLabel(img: HTMLImageElement, kind: AvatarKind, size: number): void {
  const wrap = img.parentElement
  if (wrap === null) return
  let label = wrap.querySelector<HTMLElement>(':scope > .dsh-av-name')
  if (label === null) {
    label = document.createElement('span')
    label.className = 'dsh-av-name'
    wrap.appendChild(label)
  }
  const name = displayNameFor(kind)
  if (label.textContent !== name) label.textContent = name
  label.title = name
  label.style.maxWidth = size + 'px'
  label.style.fontSize = Math.max(9, Math.round(size * 0.4)) + 'px'
  const color = nameColorFor(kind === 'ai' ? 'main' : 'user')
  if (color !== '') label.style.color = color
  else label.style.removeProperty('color')
}

/** 主题切换时把已有名字的颜色刷新一遍（不用重排布局）。 */
function refreshLabels(): void {
  for (const label of Array.from(document.querySelectorAll<HTMLElement>('.dsh-av-name'))) {
    const wrap = label.parentElement
    if (wrap === null) continue
    const kind: AvatarKind = wrap.classList.contains(WRAP.ai) ? 'ai' : 'user'
    const color = nameColorFor(kind === 'ai' ? 'main' : 'user')
    if (color !== '') label.style.color = color
    else label.style.removeProperty('color')
    const name = displayNameFor(kind)
    if (label.textContent !== name) label.textContent = name
  }
}
function decorate(kind: AvatarKind, rows: HTMLElement[]): void {
  const cfg = effectiveKind(kind)
  const live = cfg.showAvatar && hasAvatar(kind)
  const targets = new Set<HTMLElement>()
  if (live) {
    const size = clampSize(cfg.avatarSize)
    const src = avatarSrc(kind)
    for (const row of rows) {
      targets.add(row)
      const img = ensureWrap(row, kind)
      img.style.width = img.style.height = size + 'px'
      img.dataset.shape = cfg.shape
      if (img.getAttribute('src') !== src) img.src = src
      applyLabel(img, kind, size)
      // 停 3 秒看大图 + 名字
      if (img.dataset.hoverBound !== '1') {
        img.dataset.hoverBound = '1'
        attachHoverCard(img, () => {
          const names = getSettings().names
          if (kind === 'ai') {
            const session = document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') ?? ''
            const name = (session !== '' ? names.sessions[session] : '') || names.ai || '主 AI'
            return { src: img.src, name, shape: getSettings().ai.shape }
          }
          return { src: img.src, name: names.user || '我', shape: getSettings().user.shape }
        })
      }
    }
  }
  document.querySelectorAll<HTMLElement>(`.${WRAP[kind]}`).forEach((wrap) => {
    const parent = wrap.parentElement
    if (!parent || !targets.has(parent)) wrap.remove()
  })
}

/** 每轮一个 AI 头像：优先该轮最后一条有正文的 assistant-step，都没有正文时退回最后一条。 */
function answerRows(): HTMLElement[] {
  const rows = Array.from(document.querySelectorAll<HTMLElement>(ROW_SELECTOR))
  const out: HTMLElement[] = []
  let steps: HTMLElement[] = []
  const flush = (): void => {
    if (steps.length === 0) return
    // textContent 不触发排版计算；innerText 会（长会话里每次装饰都算一遍非常贵）
    const withText = steps.filter((row) => (row.textContent ?? '').trim() !== '')
    out.push(withText.length > 0 ? withText[withText.length - 1] : steps[steps.length - 1])
    steps = []
  }
  for (const row of rows) {
    const kind = row.getAttribute('data-chat-flow-kind') ?? ''
    if (USER_KINDS.has(kind)) { flush(); continue }
    if (row.matches(AI_ROW_SELECTOR)) steps.push(row)
  }
  flush()
  return out
}

/** 统计当前 DOM 里可装饰的行（诊断用）。 */
export function decorateStats(): Record<string, number | boolean> {
  return {
    user: document.querySelectorAll(USER_ROW_SELECTOR).length,
    aiSteps: document.querySelectorAll(AI_ROW_SELECTOR).length,
    aiAvatars: document.querySelectorAll(`.${WRAP.ai}`).length,
    userAvatars: document.querySelectorAll(`.${WRAP.user}`).length,
    pluginEnabled: getSettings().plugin.enabled !== false,
  }
}

// ── 包裹层 ──
function ensureWrap(row: HTMLElement, kind: AvatarKind): HTMLImageElement {
  const cls = WRAP[kind]
  let wrap = row.querySelector<HTMLElement>(`:scope > .${cls}`)
  if (!wrap) {
    wrap = document.createElement('div')
    wrap.className = cls
    row.insertBefore(wrap, row.firstChild)
  }
  let img = wrap.querySelector<HTMLImageElement>(`:scope > .${IMG}`)
  if (!img) {
    img = document.createElement('img')
    img.className = IMG
    img.alt = kind === 'ai' ? 'AI 头像' : '用户头像'
    img.draggable = false
    wrap.appendChild(img)
  }
  return img
}
