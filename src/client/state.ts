/**
 * Client 半状态：设置缓存、按种类的头像版本号与可用性、当前会话、Host 通信、订阅通知。
 * 全部可变状态私有于本模块；notify 同时驱动 DOM 层同步（layerSync）。
 */
import { DEFAULT_SETTINGS, sanitizeSettings, type GroupSettings, type KindSettings, type NamesSettings, type SessionSettings, type Settings } from '../pure/settings.js'
import type { AvatarKind } from '../pure/avatars.js'

export type { Settings, KindSettings, SessionSettings, GroupSettings, NamesSettings }

/** Host 路由前缀。 */
export const API = '/dsh-avatar-plus'

export type SessionPatch = { ai?: string | null; user?: string | null }

export type SettingsPatch = {
  plugin?: Partial<{ enabled: boolean }>
  ai?: Partial<KindSettings>
  user?: Partial<KindSettings>
  sessions?: Record<string, SessionPatch | null>
  removeSessions?: string[]
  group?: Partial<GroupSettings>
  names?: Partial<NamesSettings>
  hover?: { size?: number }
}

/** Host 返回的会话覆盖摘要。 */
export interface SessionSummary {
  id: string
  ai: boolean
  user: boolean
}

let settings: Settings = { ...DEFAULT_SETTINGS, sessions: {} }
const versions: Record<AvatarKind, number> = { ai: 0, user: 0 }
/** 两侧是否已有可用头像（Host 探测结果，当前会话口径）：没有就不渲染，避免空头像框。 */
let availability: Record<AvatarKind, boolean> = { ai: false, user: false }
/** 已配置覆盖的会话列表（Host 给）。 */
let sessionSummaries: SessionSummary[] = []
/** 当前对话绑定的会话 id：由 conversation.composer.dock 的探针组件写入。 */
let currentSessionId = ''

const listeners = new Set<() => void>()
/** DOM 层同步钩子：由 apply 注册，使每次状态刷新都把层对齐到「启用」开关。 */
let layerSync: (() => void) | null = null

export function notify(): void {
  listeners.forEach((fn) => fn())
  layerSync?.()
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function setLayerSync(fn: (() => void) | null): void { layerSync = fn }

export function getSettings(): Settings { return settings }
export function getAvatarVersion(kind: AvatarKind): number { return versions[kind] }
export function bumpAvatarVersion(kind: AvatarKind): void { versions[kind] += 1 }
export function hasAvatar(kind: AvatarKind): boolean { return availability[kind] === true }
export function getSessionSummaries(): SessionSummary[] { return sessionSummaries }
export function getCurrentSessionId(): string { return currentSessionId }

/** 当前会话的覆盖（没有则 undefined）。 */
export function sessionOverride(kind: AvatarKind): string | undefined {
  if (currentSessionId === '') return undefined
  const value = settings.sessions?.[currentSessionId]?.[kind]
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** 该种类当前生效的配置：会话只覆盖图片，尺寸 / 形状 / 显示开关沿用全局。 */
export function effectiveKind(kind: AvatarKind): KindSettings {
  return settings[kind]
}

/** 头像图片 URL：带会话时 Host 会优先返回该会话的图。 */
export function avatarSrc(kind: AvatarKind): string {
  const params = new URLSearchParams({ kind, v: String(versions[kind]) })
  if (currentSessionId !== '') params.set('session', currentSessionId)
  return `${API}/avatar?${params.toString()}`
}

/** 当前会话是否给该种类设了独立头像。 */
export function hasSessionAvatar(kind: AvatarKind): boolean {
  if (currentSessionId === '') return false
  return sessionSummaries.some((item) => item.id === currentSessionId && item[kind])
}

/** 采纳 Host 返回的可用性；缺失字段保留旧值。 */
export function setAvailability(next: unknown): void {
  if (!next || typeof next !== 'object') return
  const raw = next as Record<string, unknown>
  availability = {
    ai: typeof raw.ai === 'boolean' ? raw.ai : availability.ai,
    user: typeof raw.user === 'boolean' ? raw.user : availability.user,
  }
}

function setSessionSummaries(next: unknown): void {
  if (!Array.isArray(next)) return
  const out: SessionSummary[] = []
  for (const item of next) {
    if (!item || typeof item !== 'object') continue
    const raw = item as Record<string, unknown>
    if (typeof raw.id !== 'string' || raw.id === '') continue
    out.push({ id: raw.id, ai: raw.ai === true, user: raw.user === true })
  }
  sessionSummaries = out
}

/** 会话 id 变化时：清掉旧可用性、重新拉设置。 */
export function setCurrentSession(next: unknown): void {
  const id = typeof next === 'string' ? next : ''
  if (id === currentSessionId) return
  currentSessionId = id
  availability = { ai: false, user: false }
  notify()
  loadSettings()
}

function query(): string {
  return currentSessionId === '' ? '' : `?session=${encodeURIComponent(currentSessionId)}`
}

export function fetchJson(path: string, init?: RequestInit): Promise<any> {
  return fetch(API + path, { headers: { 'content-type': 'application/json' }, ...init }).then((r) => r.json())
}

// 请求序号：并发 load/save 时只采纳最新一次的响应（防乱序覆盖）。
let seq = 0

function applyResponse(d: any): void {
  if (d && d.ok && d.settings) {
    settings = sanitizeSettings(d.settings, settings)
    setAvailability(d.available)
    setSessionSummaries(d.sessions)
    notify()
  }
}

export function loadSettings(): void {
  const mine = ++seq
  fetchJson('/settings' + query())
    .then((d) => { if (mine === seq) applyResponse(d) })
    .catch(() => {})
}

export function saveSettings(patch: SettingsPatch): void {
  const mine = ++seq
  settings = sanitizeSettings(patch, settings) // 乐观更新，UI 立即响应
  notify()
  fetchJson('/settings' + query(), { method: 'POST', body: JSON.stringify(patch) })
    .then((d) => { if (mine === seq) applyResponse(d) })
    .catch(() => {})
}

/** 上传头像（可选会话）；成功后刷新可用性。 */
export function uploadAvatar(kind: AvatarKind, dataUrl: string, sessionId?: string): Promise<any> {
  const body: Record<string, unknown> = { kind, dataUrl }
  if (sessionId !== undefined && sessionId !== '') body.sessionId = sessionId
  return fetchJson('/avatar-upload', { method: 'POST', body: JSON.stringify(body) }).then((d) => {
    if (d && d.ok) {
      setAvailability(d.available)
      setSessionSummaries(d.sessions)
      bumpAvatarVersion(kind)
      notify()
      loadSettings()
    }
    return d
  })
}

/** 清掉某个会话的覆盖（不传则清"当前会话"）。 */
export function clearSession(sessionId: string): void {
  saveSettings({ removeSessions: [sessionId] })
}

/** 客户端诊断：把观测发给 Host 的 diag.log（出错不影响功能）。 */
export function reportDiag(payload: Record<string, unknown>): void {
  try {
    fetchJson('/diag', { method: 'POST', body: JSON.stringify(payload) }).catch(() => {})
  } catch {
    // ignore
  }
}
