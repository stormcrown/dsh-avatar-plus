/**
 * 群聊页 —— 右侧边栏里的一个 TAB。
 *
 * 数据来自 Host 的 `GET /dsh-avatar-plus/group`：
 *  - 全量：`?session=<id>` 一次拿窗口内的条目（带 rev）
 *  - 增量：`?since=<time>&scope=agents` 先补子智能体，再 `scope=main` 补主对话
 * 没有周期任务：只有挂载、切会话、点「刷新」、以及主对话 DOM 变动（1.2 秒防抖）时才拉。
 */
import * as React from 'react'
import { API, getAvatarVersion, getCurrentSessionId, getSettings, reportDiag, subscribe } from './state.js'
import { attachHoverCard } from './hover-card.js'
import { bubbleColorFor, checkTheme, nameColorFor, onThemeChange } from './palette.js'
import { GROUP_TAB_STYLES } from './group-tab-styles.js'
import { GROUP_ICON_DATA_URL } from './group-icon-data.js'
import { tr } from './i18n.js'
import { groupFontFamily } from '../pure/settings.js'

const h = React.createElement

/** 这个 TAB 类型的实现 id（同时是 body 注册用的 key）。 */
export const GROUP_TAB_ID = 'dsh-avatar-plus/group'
/** 类型判别值，`openTab(kind)` 用它。 */
export const GROUP_TAB_KIND = 'dsh-avatar-plus.group'

interface GroupEntry {
  time: number
  role: 'main' | 'subagent' | 'user' | 'event'
  name: string
  childId: string | null
  kind: 'text' | 'task' | 'report'
  text: string
}

interface GroupPayload {
  ok: boolean
  session: string
  children: Array<{ childId: string; label: string }>
  entries: GroupEntry[]
  records: number
  revision?: string
  rev?: string
  unchanged?: boolean
  error?: string
}

let sidebarApi: { openTab?: (kind: string, options?: unknown) => unknown } | null = null

/** 指南卡片/标签上用的图标：图本身内联，size 由宿主给。 */
function GroupIcon(props: any): any {
  const size = typeof props?.size === 'number' && props.size > 0 ? props.size : 16
  return h('img', {
    src: GROUP_ICON_DATA_URL,
    width: size,
    height: size,
    alt: '',
    className: props?.className,
    style: { borderRadius: '50%', objectFit: 'cover', display: 'block' },
  })
}

/** 拿住侧边栏服务后，注册类型 + body（两步都挂在 ctxx.effect 里，插件卸载即回收）。 */
function wireGroupTab(c: any): boolean {
  if (!c?.sidebarRightTabs || !c?.slots) return false
  sidebarApi = c.sidebarRight ?? null
  c.effect(() => c.sidebarRightTabs.register({
    id: GROUP_TAB_ID,
    kind: GROUP_TAB_KIND,
    priority: 'extension',
    keepMounted: true,
    title: () => tr('tab.group'),
    guide: [{
      id: 'group',
      order: 10,
      title: () => tr('tab.group'),
      description: () => tr('tab.groupHint'),
      icon: GroupIcon,
    }],
  }))
  c.slots.inject('sidebar.right.pane.tab', () => c.slots.register({
    name: 'sidebar.right.pane.tab',
    key: GROUP_TAB_ID,
  }, GroupTabBody))
  return true
}

/** 注册「群聊」这个侧边栏 TAB（类型 + body + 指南入口）。 */
export function registerGroupTab(ctx: any): void {
  const attempt = (): boolean => {
    try {
      if (typeof ctx?.inject === 'function') {
        let ok = false
        try { ctx.inject(['sidebarRightTabs'], (c: any) => { ok = wireGroupTab(c) || ok }) } catch { /* ignore */ }
        if (ok) return true
      }
      return wireGroupTab(ctx)
    } catch (error) {
      try { reportDiag({ event: 'group-tab', error: String(error) }) } catch { /* ignore */ }
      return false
    }
  }
  if (!attempt()) {
    try { reportDiag({ event: 'group-tab', error: 'sidebar-right service missing' }) } catch { /* ignore */ }
  }
}

/** 打开（或聚焦）群聊 TAB；返回是否成功。 */
export function openGroupTab(): boolean {
  try {
    sidebarApi?.openTab?.(GROUP_TAB_KIND)
    return true
  } catch {
    return false
  }
}

function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const date = new Date(ms)
  return [
    String(date.getHours()).padStart(2, '0'),
    String(date.getMinutes()).padStart(2, '0'),
    String(date.getSeconds()).padStart(2, '0'),
  ].join(':')
}

/** 把一个容器装成完整的群聊面板；返回卸载函数。 */
function mountGroupTab(host: HTMLElement, readSession: () => string): () => void {
  const style = document.createElement('style')
  style.textContent = GROUP_TAB_STYLES
  style.dataset.plugin = 'dsh-avatar-plus-group-tab'
  document.head.appendChild(style)

  const head = document.createElement('div')
  head.className = 'dsh-av-tab-head'
  const title = document.createElement('span')
  title.className = 'dsh-av-tab-title'
  title.textContent = tr('tab.group')
  const refresh = document.createElement('button')
  refresh.type = 'button'
  refresh.className = 'dsh-av-tab-refresh'
  refresh.textContent = tr('btn.refresh')
  const meta = document.createElement('span')
  meta.className = 'dsh-av-tab-meta'
  head.append(title, refresh, meta)

  const feed = document.createElement('div')
  feed.className = 'dsh-av-tab-feed'
  const toBottom = document.createElement('button')
  toBottom.type = 'button'
  toBottom.className = 'dsh-av-to-bottom'
  toBottom.textContent = tr('btn.latest')
  toBottom.style.display = 'none'
  host.append(head, feed, toBottom)
  /** 把设置里的群聊外观写成 CSS 变量，挂在这个 TAB 容器上（不再写对话区）。 */
  const applyAppearance = (): void => {
    try {
      const group = getSettings().group
      host.style.setProperty('--g-avatar', `${group.avatarSize}px`)
      host.style.setProperty('--g-font', `${group.fontSize}px`)
      host.style.setProperty('--g-family', groupFontFamily(group.font))
      host.style.setProperty('--g-width', `${group.messageWidth}%`)
      host.style.setProperty('--g-name-size', group.nameSize + 'px')
      if (group.nameFont !== '') host.style.setProperty('--g-name-family', groupFontFamily(group.nameFont))
      else host.style.removeProperty('--g-name-family')
      if (group.nameColor !== '') host.style.setProperty('--g-name-color', group.nameColor)
      else host.style.removeProperty('--g-name-color')
      if (group.bubbleColor !== '') host.style.setProperty('--g-bubble', group.bubbleColor)
      else host.style.removeProperty('--g-bubble')
    } catch { /* ignore */ }
  }
  applyAppearance()

  let session = ''
  let buffer: GroupEntry[] = []
  let shownCount = 0
  let lastTime = 0
  let revision = ''
  let disposed = false

  const pageSize = (): number => {
    const raw = getSettings().group.pageSize
    return typeof raw === 'number' && raw >= 10 ? raw : 60
  }

  const displayName = (entry: GroupEntry): string => {
    const names = getSettings().names
    if (entry.role === 'user') return names.user || '我'
    if (entry.role === 'main') return names.sessions[session] || names.ai || '主 AI'
    if (entry.childId !== null && names.agents[entry.childId] !== undefined) return names.agents[entry.childId] as string
    return entry.name
  }

  const memberKey = (entry: GroupEntry): string => (entry.role === 'main' ? 'main' : entry.role === 'user' ? 'user' : entry.childId ?? '')

  const seenKeys = new Set<string>()
  const entryKey = (entry: GroupEntry): string => `${entry.time}|${entry.role}|${entry.kind}|${entry.childId ?? ''}|${entry.text.slice(0, 32)}`

  const avatarNode = (entry: GroupEntry): HTMLElement => {
    const wrap = document.createElement('div')
    wrap.className = 'dsh-av-msg-avatar'
    const kind = entry.role === 'user' ? 'user' : 'ai'
    const agentSide = entry.role === 'subagent' || entry.role === 'event'
    const avatarSession = agentSide ? entry.childId ?? '' : session
    const params = new URLSearchParams({ kind, v: String(getAvatarVersion(kind)) })
    if (avatarSession !== '') params.set('session', avatarSession)
    const img = document.createElement('img')
    img.alt = displayName(entry)
    img.loading = 'lazy'
    img.onerror = () => {
      img.remove()
      const fallback = document.createElement('span')
      fallback.className = 'dsh-av-msg-initial'
      fallback.textContent = (displayName(entry) || '?').trim().slice(0, 1).toUpperCase()
      wrap.append(fallback)
    }
    img.src = `${API}/avatar?${params.toString()}`
    wrap.append(img)
    attachHoverCard(wrap, () => ({ src: img.src, name: displayName(entry), shape: getSettings()[kind].shape }))
    return wrap
  }

  const entryNode = (entry: GroupEntry): HTMLElement => {
    const side = entry.role === 'subagent' ? 'right' : 'left'
    const row = document.createElement('div')
    row.className = `dsh-av-msg dsh-av-msg-${side} dsh-av-msg-role-${entry.role} dsh-av-msg-kind-${entry.kind}`
    const col = document.createElement('div')
    col.className = 'dsh-av-msg-col'
    const headRow = document.createElement('div')
    headRow.className = 'dsh-av-msg-head'
    const who = displayName(entry)
    const name = document.createElement('span')
    name.className = 'dsh-av-msg-name'
    name.textContent = entry.kind === 'task' ? '派活' : entry.kind === 'report' ? `${who} · 汇报` : who
    const nameColor = nameColorFor(memberKey(entry))
    if (nameColor !== '') name.style.color = nameColor
    const time = document.createElement('span')
    time.className = 'dsh-av-msg-time'
    time.textContent = formatTime(entry.time)
    headRow.append(name, time)
    const bubble = document.createElement('div')
    bubble.className = 'dsh-av-msg-bubble'
    if (entry.role !== 'event') {
      const bubbleColor = bubbleColorFor(memberKey(entry))
      if (bubbleColor !== '') bubble.style.background = bubbleColor
    }
    const text = document.createElement('div')
    text.className = 'dsh-av-msg-text'
    text.textContent = entry.kind === 'task' ? entry.text.replace(/^派活：.*\n?/, '') : entry.text
    bubble.append(text)
    col.append(headRow, bubble)
    row.append(avatarNode(entry), col)
    return row
  }

  const renderEmpty = (message: string): void => {
    feed.innerHTML = ''
    const box = document.createElement('div')
    box.className = 'dsh-av-tab-empty'
    box.textContent = message
    feed.append(box)
  }

  const updateToBottom = (): void => {
    const away = feed.scrollHeight - feed.scrollTop - feed.clientHeight
    toBottom.style.display = away > 120 ? 'block' : 'none'
  }

  const renderFeed = (): void => {
    feed.innerHTML = ''
    seenKeys.clear()
    if (buffer.length === 0) {
      shownCount = 0
      renderEmpty(tr('msg.empty'))
      return
    }
    shownCount = Math.min(pageSize(), buffer.length)
    const fragment = document.createDocumentFragment()
    for (const entry of buffer.slice(buffer.length - shownCount)) {
      seenKeys.add(entryKey(entry))
      fragment.append(entryNode(entry))
    }
    feed.append(fragment)
    feed.scrollTop = feed.scrollHeight
    updateToBottom()
  }

  const appendEntries = (list: GroupEntry[]): void => {
    buffer = [...buffer, ...list]
    const atBottom = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 48
    const fragment = document.createDocumentFragment()
    let added = 0
    for (const entry of list) {
      const key = entryKey(entry)
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      fragment.append(entryNode(entry))
      added += 1
    }
    if (added === 0) return
    const empty = feed.querySelector('.dsh-av-tab-empty')
    if (empty !== null) empty.remove()
    feed.append(fragment)
    shownCount += added
    if (atBottom) feed.scrollTop = feed.scrollHeight
    updateToBottom()
  }

  const prependOlder = (): void => {
    if (shownCount >= buffer.length) return
    const next = Math.min(buffer.length, shownCount + pageSize())
    const older = buffer.slice(buffer.length - next, buffer.length - shownCount)
    if (older.length === 0) return
    const before = feed.scrollHeight
    const keep = feed.scrollTop
    const fragment = document.createDocumentFragment()
    let added = 0
    for (const entry of older) {
      const key = entryKey(entry)
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      fragment.append(entryNode(entry))
      added += 1
    }
    if (added === 0) { shownCount = next; return }
    feed.insertBefore(fragment, feed.firstChild)
    shownCount = next
    feed.scrollTop = keep + (feed.scrollHeight - before)
  }

  let loading = false
  let inflightFull = ''

  const loadFull = async (showLoading: boolean): Promise<void> => {
    session = readSession()
    if (session === '') {
      buffer = []
      meta.textContent = tr('msg.unbound')
      renderEmpty(tr('msg.noSession'))
      return
    }
    if (inflightFull === session) return
    inflightFull = session
    if (showLoading) {
      meta.textContent = tr('msg.loading')
      renderEmpty(tr('msg.loading'))
    }
    try {
      const response = await fetch(`${API}/group?session=${encodeURIComponent(session)}`)
      const payload = (await response.json()) as GroupPayload
      if (disposed) return
      if (!payload || payload.ok !== true) {
        meta.textContent = tr('msg.loadFailed')
        renderEmpty('Host 读不到这个会话的日志：' + (payload?.error ?? String(response.status)))
        return
      }
      revision = payload.revision ?? payload.rev ?? ''
      buffer = payload.entries
      lastTime = payload.entries.reduce((max, item) => Math.max(max, item.time), 0)
      meta.textContent = payload.children.length > 0
        ? `${payload.children.length} 个子智能体 · ${payload.entries.length} 条`
        : '还没有子智能体'
      renderFeed()
    } catch (error) {
      if (!disposed) {
        meta.textContent = tr('msg.loadFailed')
        renderEmpty('请求出错：' + String(error))
      }
    } finally {
      if (inflightFull === session) inflightFull = ''
    }
  }

  /** 增量：先子智能体，再主对话（与主聊天区一致）。 */
  const loadIncremental = async (): Promise<void> => {
    if (loading || session === '' || session !== readSession()) return
    loading = true
    try {
      for (const scope of ['agents', 'main'] as const) {
        const query = new URLSearchParams({ session, since: String(lastTime), scope })
        if (scope === 'agents' && revision !== '') query.set('rev', revision)
        const response = await fetch(`${API}/group?${query.toString()}`)
        const payload = (await response.json()) as GroupPayload
        if (disposed || payload?.ok !== true) continue
        if (payload.unchanged === true) continue
        const fresh = (payload.entries ?? []).filter((item) => item.time > lastTime)
        if (fresh.length > 0) {
          appendEntries(fresh)
          lastTime = fresh.reduce((max, item) => Math.max(max, item.time), lastTime)
          revision = payload.revision ?? payload.rev ?? revision
          meta.textContent = payload.children.length > 0
            ? `${payload.children.length} 个子智能体 · ${buffer.length} 条`
            : '还没有子智能体'
        }
      }
    } catch { /* ignore */ } finally {
      loading = false
    }
  }

  // 主对话一更新就增量拉一次（1.2 秒防抖，没有周期任务）
  let refreshTimer = 0
  const chatObserver = typeof MutationObserver === 'function'
    ? new MutationObserver((mutations) => {
        const content = document.querySelector('[data-conversation-content]')
        if (content === null) return
        for (const mutation of mutations) {
          const target = mutation.target
          if (target instanceof Node && (content.contains(target) || target === content)) {
            if (refreshTimer !== 0) return
            refreshTimer = window.setTimeout(() => { refreshTimer = 0; void loadIncremental() }, 1200)
            return
          }
        }
      })
    : null
  try { chatObserver?.observe(document.body, { childList: true, subtree: true, characterData: true }) } catch { /* ignore */ }

  const unsubSettings = subscribe(() => { applyAppearance(); if (buffer.length > 0) renderFeed() })
  const unsubTheme = onThemeChange(() => { if (buffer.length > 0) renderFeed() })
  const themeObserver = typeof MutationObserver === 'function'
    ? new MutationObserver(() => { try { checkTheme() } catch { /* ignore */ } })
    : null
  try {
    themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
    themeObserver?.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
  } catch { /* ignore */ }

  const onScroll = (): void => {
    updateToBottom()
    if (feed.scrollTop <= 48) prependOlder()
  }
  feed.addEventListener('scroll', onScroll)
  refresh.addEventListener('click', () => { void loadFull(true) })
  toBottom.addEventListener('click', () => { feed.scrollTop = feed.scrollHeight; updateToBottom() })

  void loadFull(true)

  return () => {
    disposed = true
    if (refreshTimer !== 0) window.clearTimeout(refreshTimer)
    try { chatObserver?.disconnect() } catch { /* ignore */ }
    try { themeObserver?.disconnect() } catch { /* ignore */ }
    unsubSettings()
    unsubTheme()
    feed.removeEventListener('scroll', onScroll)
    style.remove()
    host.innerHTML = ''
  }
}

/** 侧边栏 TAB 的 body。 */
export function GroupTabBody(props: any): any {
  const hostRef = React.useRef<HTMLDivElement | null>(null)
  const sessionId = typeof props?.sessionId === 'string' ? props.sessionId : ''
  React.useEffect(() => {
    const host = hostRef.current
    if (host === null) return undefined
    const read = (): string => (sessionId !== '' ? sessionId : getCurrentSessionId())
    return mountGroupTab(host, read)
  }, [sessionId])
  return h('div', { ref: hostRef, className: 'dsh-av-tab' })
}
