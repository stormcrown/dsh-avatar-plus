/**
 * 「群聊」并排页：只有在**当前会话有子智能体**时，才把对话区劈成左右两半。
 *
 * 规则：
 *  - 左边永远是原样的对话（只给滚动容器加 max-width，把内容压到左半边）；
 *  - 右边是群聊时间线（主 AI / 派活 / 子智能体发言 / 汇报）；
 *  - **没有子智能体就不分页**，一个像素都不占；
 *  - 面板可「收起」，收起后右上角留一个小按钮再展开；
 *  - 任何布局/请求异常都吞掉，绝不连累宿主页面（上一版用 `hidden` + `display:flex`
 *    覆盖导致整页被盖住，这个教训写在这里）。
 */
import { API, getAvatarVersion, getCurrentSessionId, getSettings, reportDiag, saveSettings, subscribe } from './state.js'
import { groupFontFamily } from '../pure/settings.js'
import { attachHoverCard } from './hover-card.js'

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

export interface GroupUi {
  dispose: () => void
  refreshIfOpen: () => void
}

/** 群聊面板占对话区的比例（默认值；实际取设置里的 panelRatio）。 */
const DEFAULT_PANEL_RATIO = 0.45
const MIN_PANEL_RATIO = 0.2
const MAX_PANEL_RATIO = 0.7
/** 对话区宽度低于这个值就不分页（避免把两页挤成细条）。 */
const MIN_WIDTH = 640
/** 自动刷新间隔（ms）；只在面板展开且页面可见时生效。 */

/** 布局诊断的间隔（ms）。 */
const DIAG_MS = 60000

export function createGroupUi(): GroupUi {
  const style = document.createElement('style')
  style.textContent = GROUP_STYLES
  style.dataset.plugin = 'dsh-avatar-plus-group'
  document.head.appendChild(style)

  const pane = document.createElement('div')
  pane.className = 'dsh-av-split'
  pane.style.display = 'none'

  const head = document.createElement('div')
  head.className = 'dsh-av-split-head'
  const title = document.createElement('div')
  title.className = 'dsh-av-split-title'
  title.textContent = '群聊'
  const meta = document.createElement('div')
  meta.className = 'dsh-av-split-meta'
  const actions = document.createElement('div')
  actions.className = 'dsh-av-split-actions'
  const refreshBtn = document.createElement('button')
  refreshBtn.type = 'button'
  refreshBtn.className = 'dsh-av-mini'
  refreshBtn.textContent = '刷新'
  const hideBtn = document.createElement('button')
  hideBtn.type = 'button'
  hideBtn.className = 'dsh-av-mini'
  hideBtn.textContent = '收起'
  actions.append(refreshBtn, hideBtn)
  head.append(title, meta, actions)

  const feed = document.createElement('div')
  feed.className = 'dsh-av-split-feed'
  pane.append(head, feed)
  document.body.appendChild(pane)

  const reopen = document.createElement('button')
  reopen.type = 'button'
  reopen.className = 'dsh-av-reopen'
  reopen.textContent = '群聊'
  reopen.style.display = 'none'
  document.body.appendChild(reopen)


  // 跳到最新
  const toBottom = document.createElement('button')
  toBottom.type = 'button'
  toBottom.className = 'dsh-av-to-bottom'
  toBottom.textContent = '↓ 最新'
  toBottom.style.display = 'none'
  pane.appendChild(toBottom)

  let visible = false
  let loadedSession = ''
  let hasSubagents = false
  /** 用户手动开关：open/closed；null = 跟默认走（有子智能体才自动展开）。 */
  let manual: 'open' | 'closed' | null = null
  let originalPadding: string | null = null
  let originalContentWidth: string | null = null
  let scrollHost: HTMLElement | null = null
  let pendingLayout = false
  const lastDiag = new Map<string, number>()

  /** 把「群聊页外观」写进面板的 CSS 变量（头像 / 字号 / 字体 / 消息宽度）。 */
  /** 按设置里的名字表解析显示名（我的名字 / 会话名 / 子智能体名）。 */
  const displayName = (entry: GroupEntry): string => {
    const names = getSettings().names
    if (entry.role === 'user') return names.user || '我'
    if (entry.role === 'main') return names.sessions[currentSession()] || names.ai || '主 AI'
    if (entry.childId !== null && names.agents[entry.childId] !== undefined) return names.agents[entry.childId] as string
    return entry.name
  }

  const applyAppearance = (): void => {
    try {
      const group = getSettings().group
      pane.style.setProperty('--g-avatar', `${group.avatarSize}px`)
      pane.style.setProperty('--g-font', `${group.fontSize}px`)
      pane.style.setProperty('--g-family', groupFontFamily(group.font))
      pane.style.setProperty('--g-width', `${group.messageWidth}%`)
      pane.style.setProperty('--g-name-size', group.nameSize + 'px')
      if (group.nameFont !== '') pane.style.setProperty('--g-name-family', groupFontFamily(group.nameFont))
      else pane.style.removeProperty('--g-name-family')
      if (group.nameColor !== '') pane.style.setProperty('--g-name-color', group.nameColor)
      else pane.style.removeProperty('--g-name-color')
      if (group.bubbleColor !== '') pane.style.setProperty('--g-bubble', group.bubbleColor)
      else pane.style.removeProperty('--g-bubble')
    } catch { /* ignore */ }
  }
  let lastPayload: GroupPayload | null = null
  let lastTime = 0
  let revision = ''
  /** 当前会话的全部条目（Host 给的窗口）；只在需要时渲染其中最近的一部分。 */
  let buffer: GroupEntry[] = []
  /** 已经渲染了多少条（从最新往前数）。 */
  let shownCount = 0
  const applySettings = (): void => {
    applyAppearance()
    // 改「群聊宽度」/外观后立刻重排，不用刷日志也不用重开面板
    if (visible) { try { layout() } catch { /* ignore */ } }
    // 名字改了要立刻反映在已经渲染出来的时间线上（不重新拉日志）
    if (lastPayload !== null && feed.childElementCount > 0) renderFeed(lastPayload)
  }
  applyAppearance()
  const unsubAppearance = subscribe(applySettings)
  const diag = (kind: string, detail: Record<string, unknown>): void => {
    const now = Date.now()
    const last = lastDiag.get(kind) ?? 0
    if (now - last < DIAG_MS) return
    lastDiag.set(kind, now)
    reportDiag({ event: kind, session: currentSession(), ...detail })
  }

  /** 对话区容器：宿主把聊天列渲染成 [data-conversation-content]（含 scrollBody 与输入框）。 */
  /** 面板宽度比例：设置 → 头像 → 群聊页「面板宽度」（拖中间的线会写回这里）。 */
  const panelRatio = (): number => {
    const raw = getSettings().group.panelRatio
    const value = typeof raw === 'number' && raw > 0 ? raw / 100 : DEFAULT_PANEL_RATIO
    return Math.min(MAX_PANEL_RATIO, Math.max(MIN_PANEL_RATIO, value))
  }
  const findContentHost = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-conversation-content]')

  /** 当前会话 id：宿主直接写在这个属性上（[data-conversation-session]），拿不到再用探针。 */
  const sessionFromDom = (): string => {
    const node = document.querySelector('[data-conversation-session]')
    return node?.getAttribute('data-conversation-session') ?? ''
  }

  const restoreHost = (): void => {
    if (scrollHost !== null) {
      if (originalPadding !== null) scrollHost.style.paddingRight = originalPadding
      if (originalContentWidth === null) scrollHost.style.removeProperty('--dsh-chat-content-width')
      else scrollHost.style.setProperty('--dsh-chat-content-width', originalContentWidth)
    }
    originalPadding = null
    originalContentWidth = null
  }

  /** 收起：撤掉 max-width、藏起面板，按需留一个小按钮。 */
  const collapse = (reason: string): void => {
    visible = false
    pane.style.display = 'none'
    toBottom.style.display = 'none'
    restoreHost()
    const rect = scrollHost?.getBoundingClientRect()
    if (rect !== undefined && rect !== null && rect.width >= 320) {
      reopen.style.display = 'block'
      reopen.style.left = `${Math.round(rect.left + rect.width - 52)}px`
      reopen.style.top = `${Math.round(rect.top + 8)}px`
    } else {
      reopen.style.display = 'none'
    }
    diag('group-layout', { shown: false, reason })
  }

  /** 展开：把对话压到左半边，面板贴右半边。 */
  const layout = (overrideRatio?: number): void => {
    try {
      if (pendingLayout) return
      pendingLayout = true
      const host = findContentHost()
      if (host === null) { collapse('no-host'); return }
      const rect = host.getBoundingClientRect()
      if (rect.width < MIN_WIDTH || rect.height < 240) { collapse(`narrow:${Math.round(rect.width)}x${Math.round(rect.height)}`); return }
      if (host !== scrollHost) {
        restoreHost()
        scrollHost = host
        originalPadding = host.style.paddingRight
        originalContentWidth = host.style.getPropertyValue('--dsh-chat-content-width') || null
      }
      const paneWidth = Math.round(rect.width * (overrideRatio ?? panelRatio()))
      const nextLeft = Math.round(rect.right - paneWidth)
      const nextTop = Math.round(rect.top)
      const nextHeight = Math.round(rect.height)
      // 只在真的变了才写样式：写一次就触发整页 reflow，长会话里很贵
      const pad = `${paneWidth}px`
      if (host.style.paddingRight !== pad) {
        host.style.paddingRight = pad
        host.style.setProperty('--dsh-chat-content-width', 'min(calc(100% - 48px), 920px)')
      }
      if (pane.style.display !== 'flex') pane.style.display = 'flex'

      if (pane.style.left !== `${nextLeft}px`) pane.style.left = `${nextLeft}px`
      if (pane.style.top !== `${nextTop}px`) pane.style.top = `${nextTop}px`
      if (pane.style.width !== `${paneWidth}px`) pane.style.width = `${paneWidth}px`
      if (pane.style.height !== `${nextHeight}px`) pane.style.height = `${nextHeight}px`
      visible = true
      reopen.style.display = 'none'
      diag('group-layout', { shown: true, w: Math.round(rect.width), h: Math.round(rect.height), paneW: paneWidth })
      void ensureData()
    } catch (error) {
      collapse('error:' + String(error).slice(0, 80))
    } finally {
      pendingLayout = false
    }
  }

  /**
   * 显不显示群聊页：
   *  - 用户手动点开 → 一直显示（没有子智能体也显示，就只有我和主 AI 的对话）
   *  - 用户手动收起 → 一直不显示
   *  - 默认 → 有子智能体才自动展开
   */
  const wantVisible = (): boolean => (manual === 'open' ? true : manual === 'closed' ? false : hasSubagents)
  const applyVisibility = (): void => {
    if (wantVisible()) layout()
    else collapse(manual === 'closed' ? 'user-collapsed' : hasSubagents ? 'collapsed' : 'no-subagents')
  }

  /** 当前会话 id（DOM 优先，探针兜底）。 */
  const currentSession = (): string => sessionFromDom() || getCurrentSessionId()

  const ensureData = (): void => {
    if (currentSession() === loadedSession && feed.childElementCount > 0) return
    void load()
  }

  /**
   * 拉群聊数据。
   * @param mode full 全量重建；incremental 只拉新条目（主对话更新时用）
   */
  /** 等主对话把行渲染出来（最多 5 秒），再读群聊。 */
  const waitForChatRows = async (): Promise<void> => {
    const deadline = Date.now() + 3000
    for (;;) {
      if (document.querySelectorAll('[data-chat-flow-kind]').length > 0) {
        await new Promise((resolve) => setTimeout(resolve, 200))
        return
      }
      if (Date.now() >= deadline) return
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
  }

  /** 每次完整加载的令牌：切会话太快时，旧请求的结果直接丢掉，不覆盖新会话。 */
  let loadToken = 0
  let inflightFull = ''
  /** 先拉子智能体的新增，再拉主对话的新增（保证群聊里子智能体的发言先到位）。 */
  const loadAgentsFirst = async (): Promise<void> => {
    const session = currentSession()
    if (session === '' || session !== loadedSession) return
    try {
      const agents = await fetch(`${API}/group?session=${encodeURIComponent(session)}&since=${lastTime}&scope=agents`).then((r) => r.json()) as GroupPayload
      if (agents?.ok === true && Array.isArray(agents.entries) && agents.entries.length > 0) {
        const freshAgents = agents.entries.filter((item) => item.time > lastTime)
        if (freshAgents.length > 0) {
          appendEntries(freshAgents)
          lastTime = freshAgents.reduce((max, item) => Math.max(max, item.time), lastTime)
        }
      }
      const main = await fetch(`${API}/group?session=${encodeURIComponent(session)}&since=${lastTime}&scope=main`).then((r) => r.json()) as GroupPayload
      if (main?.ok === true && Array.isArray(main.entries) && main.entries.length > 0) {
        const freshMain = main.entries.filter((item) => item.time > lastTime)
        if (freshMain.length > 0) {
          appendEntries(freshMain)
          lastTime = freshMain.reduce((max, item) => Math.max(max, item.time), lastTime)
        }
      }
    } catch { /* ignore */ }
  }
  const load = async (mode: 'full' | 'incremental' = 'full'): Promise<void> => {
    const session = currentSession()
    const switching = session !== loadedSession || mode === 'full'
    if (session === '') {
      loadedSession = ''
      hasSubagents = false
      meta.textContent = '未绑定会话'
      renderEmpty('先打开一个对话。')
      applyVisibility()
      return
    }
    if (switching) {
      if (inflightFull === session) return
      inflightFull = session
      meta.textContent = '加载中…'
      renderEmpty('加载中…')
      // 主对话先渲染：等聊天区出现行之后再来读群聊，避免两边抢着加载
      await waitForChatRows()
      if (session !== currentSession()) { inflightFull = ''; return }
    }
    const token = ++loadToken
    try {
      const params = new URLSearchParams({ session })
      if (!switching && lastTime > 0) {
        params.set('since', String(lastTime))
        if (revision !== '') params.set('rev', revision)
      }
      const response = await fetch(`${API}/group?${params.toString()}`)
      const payload = (await response.json()) as GroupPayload
      if (token !== loadToken) return
      if (!payload || payload.ok !== true) {
        if (!switching) return
        hasSubagents = false
        meta.textContent = '读取失败'
        renderEmpty('Host 读不到这个会话的日志：' + (payload?.error ?? String(response.status)))
        applyVisibility()
        return
      }
      if (payload.unchanged === true) return
      revision = payload.revision ?? payload.rev ?? ''
      hasSubagents = payload.children.length > 0
      if (switching) {
        loadedSession = session
        lastPayload = payload
        lastTime = payload.entries.reduce((max, item) => Math.max(max, item.time), 0)
        meta.textContent = hasSubagents
          ? `${payload.children.length} 个子智能体 · ${payload.entries.length} 条`
          : '这个对话里还没有子智能体'
        renderFeed(payload)
        applyVisibility()
        return
      }
      // 增量：只往后面接新条目，不重排已渲染的内容
      const fresh = payload.entries.filter((item) => item.time > lastTime)
      lastTime = payload.entries.reduce((max, item) => Math.max(max, item.time), lastTime)
      if (fresh.length > 0) appendEntries(fresh)

      if (lastPayload !== null) {
        lastPayload = { ...lastPayload, entries: [...lastPayload.entries, ...fresh], children: payload.children }
      }
      if (hasSubagents) meta.textContent = `${payload.children.length} 个子智能体 · ${(lastPayload?.entries.length ?? 0)} 条`
      applyVisibility()
    } catch (error) {
      if (token !== loadToken) return
      if (switching) {
        hasSubagents = false
        meta.textContent = '读取失败'
        renderEmpty('请求出错：' + String(error))
        applyVisibility()
      }
    } finally {
      if (inflightFull === session) inflightFull = ''
    }
  }

  const renderEmpty = (text: string): void => {
    feed.innerHTML = ''
    const box = document.createElement('div')
    box.className = 'dsh-av-split-empty'
    box.textContent = text
    feed.append(box)
  }

  /** 已渲染条目的去重键（增量追加时避免重复）。 */
  const seenKeys = new Set<string>()
  const entryKey = (entry: GroupEntry): string => `${entry.time}|${entry.role}|${entry.kind}|${entry.childId ?? ''}|${entry.text.slice(0, 32)}`

  const pageSize = (): number => {
    const raw = getSettings().group.pageSize
    return typeof raw === 'number' && raw >= 10 ? raw : 60
  }

  /** 渲染「最近 pageSize 条」；更早的等用户往上翻再补。 */
  const renderFeed = (payload: GroupPayload): void => {
    feed.innerHTML = ''
    seenKeys.clear()
    buffer = payload.entries
    if (buffer.length === 0) {
      shownCount = 0
      renderEmpty('这个对话里还没有子智能体活动。')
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

  /** 往上翻到头时，把更早的一页插到最上面（不跳视图）。 */
  const prependOlder = (): boolean => {
    if (shownCount >= buffer.length) return false
    const next = Math.min(buffer.length, shownCount + pageSize())
    const older = buffer.slice(buffer.length - next, buffer.length - shownCount)
    if (older.length === 0) return false
    const before = feed.scrollHeight
    const keep = feed.scrollTop
    const fragment = document.createDocumentFragment()
    const nodes: HTMLElement[] = []
    for (const entry of older) {
      const key = entryKey(entry)
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      const node = entryNode(entry)
      nodes.push(node)
      fragment.append(node)
    }
    if (nodes.length === 0) { shownCount = next; return true }
    const empty = feed.querySelector('.dsh-av-split-empty')
    if (empty !== null) empty.remove()
    feed.insertBefore(fragment, feed.firstChild)
    shownCount = next
    feed.scrollTop = keep + (feed.scrollHeight - before)
    return true
  }

  /** 增量追加：底部才滚到底，正在往上翻就不打断。 */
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
    const empty = feed.querySelector('.dsh-av-split-empty')
    if (empty !== null) empty.remove()
    feed.append(fragment)
    shownCount += added
    if (atBottom) feed.scrollTop = feed.scrollHeight
    updateToBottom()
  }

  /** 当前主题：按主题背景色的亮度判断（亮/暗）。 */
  let themeCache: 'light' | 'dark' | '' = ''
  const detectTheme = (): 'light' | 'dark' => {
    try {
      const probe = document.createElement('span')
      probe.style.cssText = 'display:none;background:var(--dsw-alias-bg-base,#141414);color:var(--dsw-alias-label-primary,#ddd)'
      document.body.appendChild(probe)
      const color = getComputedStyle(probe).backgroundColor
      probe.remove()
      const match = /rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(color)
      if (match === null) return 'dark'
      const r = Number(match[1]); const g = Number(match[2]); const b = Number(match[3])
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5 ? 'light' : 'dark'
    } catch {
      return 'dark'
    }
  }
  const currentTheme = (): 'light' | 'dark' => {
    if (themeCache === '') themeCache = detectTheme()
    return themeCache
  }
  /** 按主题取色板（新字段 palettes，旧配置回落到 palette）。 */
  const activePalette = (): { main: string; user: string; agents: string[] } => {
    const group = getSettings().group
    const theme = currentTheme()
    const set = group.palettes?.[theme]
    if (set !== undefined) return set
    return group.palette
  }
  /** 用 childId 算一个稳定的色板下标（同一个人每次刷新颜色不变）。 */
  const paletteIndex = (key: string, size: number): number => {
    if (size <= 0) return 0
    let hash = 2166136261
    for (let index = 0; index < key.length; index += 1) {
      hash ^= key.charCodeAt(index)
      hash = Math.imul(hash, 16777619)
    }
    return Math.abs(hash) % size
  }

  /** 主题切换后重画当前窗口（保留滚动位置与已展开的页数）。 */
  const rerenderForTheme = (): void => {
    if (!visible || buffer.length === 0) return
    const keep = shownCount
    const scrollTop = feed.scrollTop
    const atBottom = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 48
    renderFeed({ ok: true, session: currentSession(), children: lastPayload?.children ?? [], entries: buffer, records: 0 })
    let guard = 0
    while (shownCount < keep && guard < 40) {
      if (!prependOlder()) break
      guard += 1
    }
    feed.scrollTop = atBottom ? feed.scrollHeight : scrollTop
    updateToBottom()
  }

  const entryNode = (entry: GroupEntry): HTMLElement => {
    // 我和主 AI 在左边，子智能体在右边（QQ 群那种左右分栏）
    const side = entry.role === 'subagent' ? 'right' : 'left'
    const row = document.createElement('div')
    row.className = `dsh-av-msg dsh-av-msg-${side} dsh-av-msg-role-${entry.role} dsh-av-msg-kind-${entry.kind}`
    const col = document.createElement('div')
    col.className = 'dsh-av-msg-col'
    const meta2 = document.createElement('div')
    meta2.className = 'dsh-av-msg-head'
    const who = displayName(entry)
    const name = document.createElement('span')
    name.className = 'dsh-av-msg-name'
    name.textContent = entry.kind === 'task' ? '派活' : entry.kind === 'report' ? `${who} · 汇报` : who
    const time = document.createElement('span')
    time.className = 'dsh-av-msg-time'
    time.textContent = formatTime(entry.time)
    meta2.append(name, time)
    const bubble = document.createElement('div')
    bubble.className = 'dsh-av-msg-bubble'
    // 每个成员可以单独配色；没配就跟随全局/主题
    const memberKey = entry.role === 'main' ? 'main' : entry.role === 'user' ? 'user' : entry.childId ?? ''
    const group = getSettings().group
    const memberStyle = memberKey === '' ? undefined : group.members[memberKey]
    // 气泡色：成员自定义 > 色板（主 AI / 我 / 子智能体按 childId 轮换）；派活/汇报保持透明
    const palette = activePalette()
    let bubbleColor = memberStyle?.bubbleColor ?? ''
    if (bubbleColor === '' && entry.role === 'main') bubbleColor = palette.main
    if (bubbleColor === '' && entry.role === 'user') bubbleColor = palette.user
    if (bubbleColor === '' && entry.role === 'subagent' && entry.childId !== null) {
      bubbleColor = palette.agents[paletteIndex(entry.childId, palette.agents.length)] ?? ''
    }
    if (entry.role === 'event') bubbleColor = memberStyle?.bubbleColor ?? ''
    if (bubbleColor !== '') bubble.style.background = bubbleColor
    // 名字颜色：成员自定义 > 自己的气泡色 > 全局名字色（CSS 变量）> 主题
    let nameColor = memberStyle?.nameColor ?? ''
    if (nameColor === '' && bubbleColor !== '') nameColor = bubbleColor
    else if (nameColor === '' && group.nameColor !== '') nameColor = group.nameColor
    if (nameColor !== '') name.style.color = nameColor
    const text = document.createElement('div')
    text.className = 'dsh-av-msg-text'
    text.textContent = entry.kind === 'task' ? entry.text.replace(/^派活：.*\n?/, '') : entry.text
    bubble.append(text)
    col.append(meta2, bubble)
    row.append(avatarNode(entry), col)
    return row
  }

  const avatarNode = (entry: GroupEntry): HTMLElement => {
    const wrap = document.createElement('div')
    wrap.className = 'dsh-av-msg-avatar'
    // 我的话用「用户头像」，主 AI 和子智能体用「AI 头像」（子智能体还可以按它的会话单独设）
    const kind = entry.role === 'user' ? 'user' : 'ai'
    const isAgentSide = entry.role === 'subagent' || entry.role === 'event'
    const sessionId = isAgentSide ? entry.childId ?? '' : getCurrentSessionId()
    const params = new URLSearchParams({ kind, v: String(getAvatarVersion(kind)) })
    if (sessionId !== '') params.set('session', sessionId)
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
    // 停 3 秒看大图 + 名字
    attachHoverCard(wrap, () => ({ src: img.src, name: displayName(entry), shape: getSettings()[kind].shape }))
    return wrap
  }

  hideBtn.addEventListener('click', () => { manual = 'closed'; collapse('user-collapsed') })
  reopen.addEventListener('click', () => { manual = 'open'; applyVisibility() })
  refreshBtn.addEventListener('click', () => { loadedSession = ''; void load('full') })

  // 拖中间的线改宽度（松手才落盘，避免每帧写设置）
  // 滚上去时右下角出现「↓ 最新」
  const updateToBottom = (): void => {
    if (!visible) { toBottom.style.display = 'none'; return }
    const away = feed.scrollHeight - feed.scrollTop - feed.clientHeight
    toBottom.style.display = away > 120 ? 'block' : 'none'
  }
  feed.addEventListener('scroll', () => {
    updateToBottom()
    // 往上翻到头就补一页更早的记录
    if (feed.scrollTop <= 48) prependOlder()
  })
  toBottom.addEventListener('click', () => {
    feed.scrollTop = feed.scrollHeight
    updateToBottom()
  })

  const onResize = (): void => { try { applyVisibility() } catch { /* ignore */ } }
  window.addEventListener('resize', onResize)

  // 尺寸变了才重排：ResizeObserver 替代原来 1.5 秒一次的轮询（那会反复触发整页 reflow）
  let resizeObserver: ResizeObserver | null = null
  const watchHost = (): void => {
    if (typeof ResizeObserver !== 'function') return
    try { resizeObserver?.disconnect() } catch { /* ignore */ }
    resizeObserver = new ResizeObserver(() => { try { if (visible) layout() } catch { /* ignore */ } })
    const host = findContentHost()
    if (host !== null) { try { resizeObserver.observe(host) } catch { /* ignore */ } }
  }
  watchHost()

  // 主对话一更新（有新行/流式增长）就增量拉一次；1.2 秒防抖
  let updateTimer = 0
  /** 主对话有新内容就排一次增量刷新（1.2 秒防抖，无定时器）。 */
  const scheduleRefresh = (): void => {
    if (!visible || updateTimer !== 0) return
    updateTimer = window.setTimeout(() => { updateTimer = 0; void loadAgentsFirst() }, 1200)
  }
  // 观察整个 body：React 换会话会把 [data-conversation-content] 整个换掉，
  // 只盯旧节点会永久失效（这就是之前"完全不更新"的原因）；这里按节点是否落在对话区里过滤。
  const chatObserver = typeof MutationObserver === 'function'
    ? new MutationObserver((mutations) => {
        if (!visible) return
        const host = findContentHost()
        if (host === null) return
        for (const mutation of mutations) {
          const target = mutation.target
          if (target instanceof Node && (host.contains(target) || target === host)) { scheduleRefresh(); return }
        }
      })
    : null
  const attachChatObserver = (): void => {
    if (chatObserver === null) return
    try { chatObserver.disconnect() } catch { /* ignore */ }
    try { chatObserver.observe(document.body, { childList: true, subtree: true, characterData: true }) } catch { /* ignore */ }
  }
  attachChatObserver()





  // 主题切换 → 换一套色板重画（亮色/暗色各一套）
  const themeObserver = typeof MutationObserver === 'function'
    ? new MutationObserver(() => {
        try {
          const next = detectTheme()
          if (next === themeCache) return
          themeCache = next
          rerenderForTheme()
        } catch { /* ignore */ }
      })
    : null
  try {
    themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
    themeObserver?.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] })
  } catch { /* ignore */ }

  const initial = window.setTimeout(() => { try { void load() } catch { /* ignore */ } }, 700)

  return {
    dispose: () => {
      window.clearTimeout(initial)
      window.removeEventListener('resize', onResize)
      try { resizeObserver?.disconnect() } catch { /* ignore */ }
      try { chatObserver?.disconnect() } catch { /* ignore */ }
      try { themeObserver?.disconnect() } catch { /* ignore */ }
      unsubAppearance()
      restoreHost()
      pane.remove()
      reopen.remove()
      style.remove()
    },
    // 切会话：忘掉手动开/关状态和增量游标，重新按「有没有子智能体」决定展开
    refreshIfOpen: () => { manual = null; loadedSession = ''; lastTime = 0; revision = ''; void load('full') },
  }
}

function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const date = new Date(ms)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

const GROUP_STYLES = `
.dsh-av-split{position:fixed;z-index:30;display:flex;flex-direction:column;
  background:var(--dsw-alias-bg-base,#141414);border-left:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.3));
  color:var(--dsw-alias-label-primary,#ddd);overflow:hidden}
.dsh-av-split-head{display:flex;align-items:center;gap:8px;padding:8px 10px;flex:none;
  border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.25))}
.dsh-av-split-title{font-weight:600;font-size:12px}
.dsh-av-split-meta{font-size:11px;color:var(--dsw-alias-label-secondary,#999);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-av-split-actions{margin-left:auto;display:flex;gap:4px;flex:none}
.dsh-av-mini{font-size:11px;padding:2px 8px;border-radius:6px;cursor:pointer;
  border:1px solid var(--dsw-alias-border-l1,#555);background:transparent;color:var(--dsw-alias-label-secondary,#999)}
.dsh-av-mini:hover{color:var(--dsw-alias-label-primary,#ddd)}
.dsh-av-split-feed{flex:1;overflow-y:auto;padding:10px 12px;display:flex;flex-direction:column;gap:8px}
.dsh-av-split-empty{color:var(--dsw-alias-label-tertiary,#888);font-size:12px;text-align:center;padding:20px 0}

.dsh-av-to-bottom{position:absolute;right:12px;bottom:12px;z-index:3;font-size:11px;padding:4px 10px;border-radius:12px;cursor:pointer;
  border:1px solid var(--dsw-alias-border-l1,#555);background:var(--dsw-alias-bg-overlay,#1b1b1b);color:var(--dsw-alias-label-primary,#ddd);opacity:.9}
.dsh-av-to-bottom:hover{opacity:1}
.dsh-av-reopen{position:fixed;z-index:31;font-size:11px;padding:4px 8px;border-radius:6px;cursor:pointer;
  border:1px solid var(--dsw-alias-border-l1,#555);background:var(--dsw-alias-bg-overlay,#1b1b1b);
  color:var(--dsw-alias-label-secondary,#999);opacity:.8}
.dsh-av-reopen:hover{opacity:1;color:var(--dsw-alias-label-primary,#ddd)}
/* 消息行：头像贴边（他人靠左、主 AI 靠右），气泡紧跟头像、按「消息宽度」限宽，不浪费两侧空间 */
/* 消息行：我和主 AI 靠左、子智能体靠右；名字在气泡上方（不进气泡），气泡按「气泡宽度」限宽 */
.dsh-av-msg{display:flex;gap:8px;align-items:flex-start;width:100%;box-sizing:border-box}
.dsh-av-msg-left{flex-direction:row}
.dsh-av-msg-right{flex-direction:row-reverse}
.dsh-av-msg-event{opacity:.92}
.dsh-av-msg-avatar{width:var(--g-avatar,24px);height:var(--g-avatar,24px);flex:none;border-radius:50%;overflow:hidden;
  display:flex;align-items:center;justify-content:center;
  background:var(--dsw-alias-bg-layer-1,#222);border:1px solid var(--dsw-alias-border-l1,#555)}
.dsh-av-msg-avatar img{width:100%;height:100%;object-fit:cover;display:block}
.dsh-av-msg-initial{font-size:calc(var(--g-font,12px) * .9);font-weight:600;color:#fff}
.dsh-av-msg-col{display:flex;flex-direction:column;min-width:0;flex:0 1 auto;
  max-width:calc(min(100%, var(--g-width,92%)) - var(--g-avatar,24px) - 8px)}
.dsh-av-msg-right .dsh-av-msg-col{align-items:flex-end}
.dsh-av-msg-head{display:flex;align-items:baseline;gap:6px;margin:0 2px 3px;max-width:100%}
.dsh-av-msg-name{font-size:var(--g-name-size,12px);font-family:var(--g-name-family,inherit);
  color:var(--g-name-color,var(--dsw-alias-label-secondary,#999));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-av-msg-time{font-size:calc(var(--g-name-size,12px) - 2px);color:var(--dsw-alias-label-tertiary,#888);flex:none}
.dsh-av-msg-bubble{min-width:0;max-width:100%;
  background:var(--g-bubble,var(--g-bubble-default,var(--dsw-alias-bg-layer-1,rgba(255,255,255,.03))));
  border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.25));border-radius:8px;padding:6px 9px;
  font-family:var(--g-family,system-ui);box-sizing:border-box}
.dsh-av-msg-role-main .dsh-av-msg-bubble{border-color:rgba(74,158,255,.35)}
.dsh-av-msg-role-user .dsh-av-msg-bubble{border-color:rgba(120,220,140,.35)}
.dsh-av-msg-event{--g-bubble-default:transparent}
.dsh-av-msg-event .dsh-av-msg-bubble{border-style:dashed}
.dsh-av-msg-text{font-size:var(--g-font,12px);line-height:1.55;white-space:pre-wrap;word-break:break-word}
`