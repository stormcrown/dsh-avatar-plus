/**
 * 设置模型的单一事实源（Host 与 Client 共用同一份净化实现）。
 * 纯函数：无 node: / DOM 依赖。
 *
 * `sanitizeSettings(patch, current)` 同时承担两个角色：
 * Host 收到 POST 时的权威净化，以及 Client 收到响应后的浅合并
 * —— 两者语义相同（「有就用、非法或缺失就沿用当前值」），所以只留一个实现。
 *
 * 会话级覆盖（0.3.0）：`sessions[sessionId] = { ai?: path, user?: path }`，
 * 只覆盖头像图片；尺寸 / 形状 / 显示开关仍沿用全局设置。
 */

import { isSessionId } from './avatars.js'

/** 头像框形状：圆形（默认）或方形。 */
export type AvatarShape = 'circle' | 'square'

export const AVATAR_SHAPES: readonly AvatarShape[] = ['circle', 'square']

export interface KindSettings {
  showAvatar: boolean
  /** 自定义图片绝对路径；空串表示用数据目录里的上传图。 */
  avatarPath: string
  avatarSize: number
  shape: AvatarShape
}

/** 没填字体名时用的系统字体栈。 */
export const GROUP_FONT_FALLBACK = 'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif'

/** 旧版的字体枚举（升级时映射成具体字体名，避免老设置变空白）。 */
export const LEGACY_GROUP_FONTS: Readonly<Record<string, string>> = {
  system: '',
  sans: 'Microsoft YaHei',
  mono: 'Consolas',
  serif: 'SimSun',
  kai: 'KaiTi',
}

/** 字体名输入框的候选（datalist 用；用户也可以手填任何系统里装了的字体）。 */
export const GROUP_FONT_PRESETS: readonly string[] = [
  'Microsoft YaHei',
  'Microsoft JhengHei',
  'SimSun',
  'SimHei',
  'KaiTi',
  'FangSong',
  'DengXian',
  'PingFang SC',
  'Noto Sans SC',
  'Consolas',
  'Cascadia Code',
  'JetBrains Mono',
  'Segoe UI',
  'Georgia',
  'Times New Roman',
]

export const NAME_MAX = 40
export const MAX_SESSION_NAMES = 200
export const MAX_AGENT_NAMES = 400

/** 悬停大图（头像停 3 秒弹出的那张）。 */
export interface HoverSettings {
  /** 卡片大图边长（px）。 */
  size: number
}

export const HOVER_MIN = 96
export const HOVER_MAX = 512
export const HOVER_DEFAULT = 192

export interface NamesSettings {
  /** 主 AI 的默认名（空 = 「主 AI」）。 */
  ai: string
  /** 用户（我）的默认名（空 = 「我」）。 */
  user: string
  /** sessionId → 这个对话里主 AI 的显示名（空 = 用默认名）。 */
  sessions: Record<string, string>
  /** childId → 子智能体的显示名（空 = 用日志里的标签）。 */
  agents: Record<string, string>
}

/** 名字净化：去控制字符/换行、压空格、限长。 */
export function sanitizeName(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)
}

/** 群聊页外观 + 时间线窗口。 */
export interface GroupSettings {
  avatarSize: number
  fontSize: number
  /** 系统字体名；空串 = 系统默认栈。 */
  font: string
  /** 气泡最大宽度占面板宽度的百分比。 */
  messageWidth: number
  /** 群聊面板占对话区的宽度百分比（拖中间的线改的就是它）。 */
  panelRatio: number
  /** 名字字体（系统字体名；空 = 跟随主题/系统默认）。 */
  nameFont: string
  /** 名字字号（px）。 */
  nameSize: number
  /** 名字颜色（#rrggbb；空 = 跟随主题）。 */
  nameColor: string
  /** 气泡背景色（#rrggbb；空 = 跟随主题）。 */
  bubbleColor: string
  /** 每个成员（main / user / childId）的单独配色。 */
  members: Record<string, MemberStyle>
  /** 默认气泡配色（兼容旧字段；等于 palettes.dark）。 */
  palette: GroupPalette
  /** 亮色 / 暗色两套色板，按主题自动选。 */
  palettes: { light: GroupPalette; dark: GroupPalette }
  /** 派活/汇报这类事件最多保留多少条。 */
  maxEvents: number
  /** 主 AI 正文最多保留多少条。 */
  mainText: number
  /** 每个子智能体正文最多保留多少条。 */
  agentText: number
  /** 我自己的话最多保留多少条。 */
  userText: number
  /** 单条消息正文的字符上限。 */
  textMax: number
  /** 一次显示多少条（往上翻再加载更早的）。 */
  pageSize: number
}

export const GROUP_EVENTS_MIN = 20
export const GROUP_EVENTS_MAX = 800
export const GROUP_MAIN_MIN = 10
export const GROUP_MAIN_MAX = 800
export const GROUP_AGENT_MIN = 5
export const GROUP_AGENT_MAX = 300
export const GROUP_USER_MIN = 5
export const GROUP_USER_MAX = 300
export const GROUP_TEXT_MIN = 200
export const GROUP_TEXT_MAX_LIMIT = 20000
export const GROUP_NAME_MIN = 8
export const GROUP_NAME_MAX = 28
export const GROUP_PAGE_MIN = 20
export const GROUP_PAGE_MAX = 300

export const GROUP_AVATAR_MIN = 16
export const GROUP_AVATAR_MAX = 128
export const GROUP_FONT_NAME_MAX = 60
export const GROUP_FONT_MIN = 10
export const GROUP_FONT_MAX = 20
export const GROUP_WIDTH_MIN = 50
export const GROUP_WIDTH_MAX = 100
export const GROUP_RATIO_MIN = 20
export const GROUP_RATIO_MAX = 70
export const COLOR_MAX = 9

/** 单个成员的配色（只支持 #rgb / #rrggbb，空 = 跟随主题）。 */
export interface MemberStyle {
  nameColor?: string
  bubbleColor?: string
}

/** 默认气泡配色：主 AI / 我 / 子智能体轮换色板。 */
export interface GroupPalette {
  main: string
  user: string
  agents: string[]
}

export const PALETTE_AGENT_MAX = 24

/** 暗色主题：比原来浅一档，仍压得住深色背景。 */
export const DEFAULT_GROUP_PALETTE: GroupPalette = {
  main: '#3a4f6b',
  user: '#31513d',
  agents: [
    '#4a3b63',
    '#5a4330',
    '#35584a',
    '#5c3a49',
    '#35485e',
    '#5c553b',
    '#3d5439',
    '#543b39',
    '#354e55',
    '#4a3d63',
  ],
}

/** 亮色主题：浅底 + 同色系淡淡一层。 */
export const DEFAULT_GROUP_PALETTE_LIGHT: GroupPalette = {
  main: '#dbeafe',
  user: '#dcf5e3',
  agents: [
    '#ece4ff',
    '#ffe8d6',
    '#d9f2e2',
    '#ffe0e9',
    '#e2eafc',
    '#fff3cf',
    '#e6f5d8',
    '#ffe1dc',
    '#d9f0f4',
    '#e9e2fb',
  ],
}

/** 用 childId 算一个稳定的色板下标（同一个人颜色不变，可直接单测）。 */
export function agentColorIndex(key: string, size: number): number {
  if (size <= 0) return 0
  let hash = 2166136261
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash) % size
}

/** 颜色净化：只留 #rgb / #rrggbb，其余一律当"跟随主题"。 */
export function sanitizeColor(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(text)) return ''
  return text.toLowerCase()
}

const MAX_MEMBER_STYLES = 400

/** 两套色板：各自按 pickPalette 净化；缺一套就继承另一套。 */
function pickPalettes(value: unknown, fallback: { light: GroupPalette; dark: GroupPalette } | GroupPalette): { light: GroupPalette; dark: GroupPalette } {
  const base = 'dark' in fallback
    ? fallback
    : { dark: fallback as GroupPalette, light: DEFAULT_GROUP_PALETTE_LIGHT }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { dark: pickPalette(undefined, base.dark), light: pickPalette(undefined, base.light) }
  }
  const raw = value as Record<string, unknown>
  return {
    dark: pickPalette(raw.dark, base.dark),
    light: pickPalette(raw.light, base.light),
  }
}

/** 色板净化：颜色非法就退回默认值；主 AI / 我 各一个，子智能体最多 24 个。 */
function pickPalette(value: unknown, fallback: GroupPalette | undefined): GroupPalette {
  const base = fallback ?? DEFAULT_GROUP_PALETTE
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { main: base.main, user: base.user, agents: [...base.agents] }
  }
  const raw = value as Record<string, unknown>
  const main = raw.main === undefined ? base.main : sanitizeColor(raw.main)
  const user = raw.user === undefined ? base.user : sanitizeColor(raw.user)
  let agents = [...base.agents]
  if (Array.isArray(raw.agents)) {
    agents = raw.agents
      .slice(0, PALETTE_AGENT_MAX)
      .map((item) => sanitizeColor(item))
      .filter((item) => item !== '')
    if (agents.length === 0) agents = [...base.agents]
  }
  return { main, user, agents }
}

function pickMemberStyles(value: unknown, fallback: Record<string, MemberStyle>): Record<string, MemberStyle> {
  const out: Record<string, MemberStyle> = { ...(fallback ?? {}) }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isSessionId(key)) continue
    if (raw === null) { delete out[key]; continue }
    const entry = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const next: MemberStyle = {}
    const nameColor = sanitizeColor(entry.nameColor)
    const bubbleColor = sanitizeColor(entry.bubbleColor)
    if (nameColor !== '') next.nameColor = nameColor
    if (bubbleColor !== '') next.bubbleColor = bubbleColor
    if (next.nameColor === undefined && next.bubbleColor === undefined) delete out[key]
    else if (Object.keys(out).length < MAX_MEMBER_STYLES || out[key] !== undefined) out[key] = next
  }
  return out
}

export const DEFAULT_GROUP_SETTINGS: GroupSettings = {
  avatarSize: 24,
  fontSize: 12,
  font: '',
  messageWidth: 92,
  panelRatio: 45,
  palette: { main: DEFAULT_GROUP_PALETTE.main, user: DEFAULT_GROUP_PALETTE.user, agents: [...DEFAULT_GROUP_PALETTE.agents] },
  palettes: {
    dark: { main: DEFAULT_GROUP_PALETTE.main, user: DEFAULT_GROUP_PALETTE.user, agents: [...DEFAULT_GROUP_PALETTE.agents] },
    light: { main: DEFAULT_GROUP_PALETTE_LIGHT.main, user: DEFAULT_GROUP_PALETTE_LIGHT.user, agents: [...DEFAULT_GROUP_PALETTE_LIGHT.agents] },
  },
  nameFont: '',
  nameSize: 12,
  nameColor: '',
  bubbleColor: '',
  members: {},
  maxEvents: 120,
  mainText: 80,
  agentText: 24,
  userText: 30,
  textMax: 1600,
  pageSize: 60,
}

function clampRange(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, Math.round(num)))
}

/**
 * 字体名净化：去掉会破坏 CSS 声明或注入的字符，限制长度；空串表示系统默认。
 * 旧枚举值（system/sans/mono/serif/kai）映射成具体字体名。
 */
export function sanitizeFontName(value: unknown): string {
  if (typeof value !== 'string') return ''
  let name = value.trim()
  if (name in LEGACY_GROUP_FONTS) return LEGACY_GROUP_FONTS[name]
  name = name.replace(/["'`\\;{}<>]/g, '').replace(/\s+/g, ' ').trim()
  if (name.length > GROUP_FONT_NAME_MAX) name = name.slice(0, GROUP_FONT_NAME_MAX).trim()
  return name
}

/** 生成可安全写进 CSS 的 font-family（字体名加引号，兜底系统栈）。 */
export function groupFontFamily(font: string): string {
  const name = sanitizeFontName(font)
  return name === '' ? GROUP_FONT_FALLBACK : `"${name}", ${GROUP_FONT_FALLBACK}`
}
/** 单个会话的覆盖：只有图片路径，其余沿用全局。 */
export interface SessionSettings {
  ai?: string
  user?: string
}

export interface Settings {
  plugin: { enabled: boolean }
  ai: KindSettings
  user: KindSettings
  /** 会话 id → 覆盖；id 必须过 `isSessionId`。 */
  sessions: Record<string, SessionSettings>
  /** 群聊页外观。 */
  group: GroupSettings
  /** 显示名。 */
  names: NamesSettings
  /** 悬停大图。 */
  hover: HoverSettings
}

export const AVATAR_MIN = 16
export const AVATAR_MAX = 128
export const DEFAULT_AVATAR_SIZE = 32
/** 会话覆盖条目上限（防止设置文件无限涨）。 */
export const MAX_SESSIONS = 200
/** 单个路径字段的字符上限。 */
const MAX_PATH_LENGTH = 1024

export function isAvatarShape(value: unknown): value is AvatarShape {
  return value === 'circle' || value === 'square'
}

function pickKind(value: unknown, fallback: KindSettings): KindSettings {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    showAvatar: typeof raw.showAvatar === 'boolean' ? raw.showAvatar : fallback.showAvatar,
    avatarPath: typeof raw.avatarPath === 'string' ? raw.avatarPath : fallback.avatarPath,
    avatarSize: clampSize(raw.avatarSize ?? fallback.avatarSize),
    shape: isAvatarShape(raw.shape) ? raw.shape : fallback.shape,
  }
}

const DEFAULT_KIND: KindSettings = { showAvatar: true, avatarPath: '', avatarSize: DEFAULT_AVATAR_SIZE, shape: 'circle' }

export const DEFAULT_SETTINGS: Settings = {
  plugin: { enabled: true },
  ai: DEFAULT_KIND,
  user: DEFAULT_KIND,
  sessions: {},
  group: DEFAULT_GROUP_SETTINGS,
  names: { ai: '', user: '', sessions: {}, agents: {} },
  hover: { size: HOVER_DEFAULT },
}

/** 尺寸钳到 16–128；非法值回落默认。 */
export function clampSize(n: unknown): number {
  const num = typeof n === 'number' ? n : Number(n)
  if (!Number.isFinite(num)) return DEFAULT_AVATAR_SIZE
  return Math.min(AVATAR_MAX, Math.max(AVATAR_MIN, Math.round(num)))
}

function pickPath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '' || trimmed.length > MAX_PATH_LENGTH) return undefined
  return trimmed
}

/**
 * 把一个会话 patch 合并到已有条目上：
 * - 字符串 → 设成该路径；
 * - `null` 或空串 → 清掉该种类（回到继承全局）；
 * - 其它非法值 → 忽略（沿用旧值）；
 * - 合并后两种都空 → 返回 null（整条删掉）。
 */
function mergeSession(patch: unknown, previous: SessionSettings | undefined): SessionSettings | null {
  const out: SessionSettings = { ...(previous ?? {}) }
  const raw = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
  for (const kind of ['ai', 'user'] as const) {
    if (!(kind in raw)) continue
    const value = raw[kind]
    if (value === null || value === '') { delete out[kind]; continue }
    const picked = pickPath(value)
    if (picked === undefined) continue
    out[kind] = picked
  }
  return out.ai === undefined && out.user === undefined ? null : out
}

/**
 * 净化 sessions 表：非法 id 丢弃；逐个合并；`previous` 里存在但 patch 没提到的条目保留
 * （POST 只发改动的部分，不改整表）。
 */
function pickSessions(value: unknown, previous: Record<string, SessionSettings>): Record<string, SessionSettings> {
  const out: Record<string, SessionSettings> = { ...previous }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out
  let count = Object.keys(out).length
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isSessionId(id)) continue
    const merged = mergeSession(raw, out[id])
    if (merged === null) {
      if (out[id] !== undefined) { delete out[id]; count -= 1 }
      continue
    }
    if (out[id] === undefined) {
      if (count >= MAX_SESSIONS) continue
      count += 1
    }
    out[id] = merged
  }
  return out
}

/**
 * 逐字段净化 + 浅合并：非法/缺失字段沿用 `current`，未知字段（含历史遗留的 roundLabel 等）直接丢弃。
 * 对同一输入幂等；`current` 传 DEFAULT_SETTINGS 即为「读文件」路径。
 */
/** 群聊页外观：逐字段钳制，字体只认枚举。 */
function pickGroup(value: unknown, fallback: GroupSettings): GroupSettings {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    avatarSize: clampRange(raw.avatarSize, GROUP_AVATAR_MIN, GROUP_AVATAR_MAX, fallback.avatarSize),
    fontSize: clampRange(raw.fontSize, GROUP_FONT_MIN, GROUP_FONT_MAX, fallback.fontSize),
    font: typeof raw.font === 'string' ? sanitizeFontName(raw.font) : fallback.font,
    messageWidth: clampRange(raw.messageWidth, GROUP_WIDTH_MIN, GROUP_WIDTH_MAX, fallback.messageWidth),
    panelRatio: clampRange(raw.panelRatio, GROUP_RATIO_MIN, GROUP_RATIO_MAX, fallback.panelRatio),
    nameFont: typeof raw.nameFont === 'string' ? sanitizeFontName(raw.nameFont) : fallback.nameFont,
    nameSize: clampRange(raw.nameSize, GROUP_NAME_MIN, GROUP_NAME_MAX, fallback.nameSize),
    nameColor: typeof raw.nameColor === 'string' ? sanitizeColor(raw.nameColor) : fallback.nameColor,
    bubbleColor: typeof raw.bubbleColor === 'string' ? sanitizeColor(raw.bubbleColor) : fallback.bubbleColor,
    members: pickMemberStyles(raw.members, fallback.members),
    palette: pickPalette(raw.palette, fallback.palette),
    palettes: pickPalettes(raw.palettes, fallback.palettes ?? fallback.palette),
    maxEvents: clampRange(raw.maxEvents, GROUP_EVENTS_MIN, GROUP_EVENTS_MAX, fallback.maxEvents),
    mainText: clampRange(raw.mainText, GROUP_MAIN_MIN, GROUP_MAIN_MAX, fallback.mainText),
    agentText: clampRange(raw.agentText, GROUP_AGENT_MIN, GROUP_AGENT_MAX, fallback.agentText),
    userText: clampRange(raw.userText, GROUP_USER_MIN, GROUP_USER_MAX, fallback.userText),
    textMax: clampRange(raw.textMax, GROUP_TEXT_MIN, GROUP_TEXT_MAX_LIMIT, fallback.textMax),
    pageSize: clampRange(raw.pageSize, GROUP_PAGE_MIN, GROUP_PAGE_MAX, fallback.pageSize),
  }
}

export function sanitizeSettings(patch: unknown, current: Settings): Settings {
  const p = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
  const plugin = p.plugin && typeof p.plugin === 'object' ? (p.plugin as Record<string, unknown>) : {}
  return {
    plugin: { enabled: typeof plugin.enabled === 'boolean' ? plugin.enabled : current.plugin.enabled },
    ai: pickKind(p.ai, current.ai),
    user: pickKind(p.user, current.user),
    sessions: pickSessions(p.sessions, current.sessions ?? {}),
    group: pickGroup(p.group, current.group ?? DEFAULT_GROUP_SETTINGS),
    names: pickNames(p.names, current.names),
    hover: pickHover(p.hover, current.hover),
  }
}

/** 悬停大图尺寸：钳到 96–320。 */
function pickHover(value: unknown, fallback: HoverSettings | undefined): HoverSettings {
  const raw = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return { size: clampRange(raw.size, HOVER_MIN, HOVER_MAX, fallback?.size ?? HOVER_DEFAULT) }
}

/** 名字表：逐项净化；patch 里出现的键覆盖、空串表示删掉该键。 */
function pickNames(value: unknown, fallback: NamesSettings | undefined): NamesSettings {
  const current = fallback ?? { ai: '', user: '', sessions: {}, agents: {} }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { ...current, sessions: { ...current.sessions }, agents: { ...current.agents } }
  const raw = value as Record<string, unknown>
  const sessions = { ...current.sessions }
  const agents = { ...current.agents }
  const mergeInto = (target: Record<string, string>, patch: unknown, max: number): void => {
    if (patch !== null && typeof patch === 'object' && !Array.isArray(patch)) {
      for (const [key, name] of Object.entries(patch as Record<string, unknown>)) {
        if (!isSessionId(key)) continue
        const clean = sanitizeName(name)
        if (clean === '') delete target[key]
        else if (Object.keys(target).length < max || target[key] !== undefined) target[key] = clean
      }
    }
  }
  mergeInto(sessions, raw.sessions, MAX_SESSION_NAMES)
  mergeInto(agents, raw.agents, MAX_AGENT_NAMES)
  // 兼容旧版字段 self（当成「我的名字」）
  const rawUser = typeof raw.user === 'string' ? raw.user : typeof raw.self === 'string' ? raw.self : undefined
  return {
    ai: typeof raw.ai === 'string' ? sanitizeName(raw.ai) : current.ai,
    user: rawUser !== undefined ? sanitizeName(rawUser) : current.user,
    sessions,
    agents,
  }
}

/** 从 patch 里读「要删掉的会话 id」列表（删除走显式字段，避免和「清空图片」混淆）。 */
export function readRemoveSessions(patch: unknown): string[] {
  const p = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
  const raw = p.removeSessions
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (isSessionId(item) && !out.includes(item)) out.push(item)
  }
  return out
}

/** 该会话该种类实际生效的头像路径（会话覆盖优先，否则全局）。 */
export function effectiveAvatarPath(settings: Settings, kind: 'ai' | 'user', sessionId: string | null | undefined): string {
  if (sessionId !== null && sessionId !== undefined && isSessionId(sessionId)) {
    const override = settings.sessions?.[sessionId]?.[kind]
    if (typeof override === 'string' && override !== '') return override
  }
  return settings[kind].avatarPath
}

/** 只有一个布尔问题的便捷判断：该会话该种类是否有独立覆盖。 */
export function hasSessionOverride(settings: Settings, sessionId: string | null | undefined, kind: 'ai' | 'user'): boolean {
  if (sessionId === null || sessionId === undefined || !isSessionId(sessionId)) return false
  const value = settings.sessions?.[sessionId]?.[kind]
  return typeof value === 'string' && value !== ''
}
