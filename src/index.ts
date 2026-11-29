/**
 * dsh-avatar-plus —— Host 半：webServer 路由 + 磁盘存储 + 设置读写。
 *
 * 路由（每个都过同一道「回环 + 同源」信任闸，全部挂 ctx.effect，卸载即净）：
 *   GET  /dsh-avatar-plus/avatar?kind=ai|user[&session=<id>]  → 头像图片字节（没有 → 404）
 *   GET  /dsh-avatar-plus/settings                            → { settings, available }
 *   POST /dsh-avatar-plus/settings                            → 部分 patch 写入（可带 removeSessions）
 *   POST /dsh-avatar-plus/avatar-upload                       → { kind, sessionId?, dataUrl } 上传
 *   POST /dsh-avatar-plus/diag                                → 客户端侧观测（写 diag.log，排查用）
 *
 * 存储：$DSH_HOME/dsh-avatar-plus/
 *   settings.json                       全局 + 会话覆盖
 *   avatar-ai.<ext> / avatar-user.<ext> 全局头像
 *   session-<id>-ai.<ext> …             会话级头像
 *
 * 纯逻辑在 src/pure/*（与 Client 半共享同一份实现）。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import {
  MAX_UPLOAD_BYTES,
  avatarFileNames,
  avatarFileStem,
  contentTypeForExt,
  isAvatarKind,
  isSessionId,
  isSupportedExt,
  parseImageDataUrl,
  sessionAvatarNames,
  type AvatarKind,
} from './pure/avatars.js'
import {
  DEFAULT_SETTINGS,
  readRemoveSessions,
  sanitizeSettings,
  type Settings,
} from './pure/settings.js'
import { readAgents, readGroup } from './host-session-log.js'

const DATA_DIR = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'dsh-avatar-plus')
const DATA_DIR_ABS = resolve(DATA_DIR)
const SETTINGS_FILE = join(DATA_DIR, 'settings.json')
const DIAG_FILE = join(DATA_DIR, 'diag.log')
const DIAG_MAX_BYTES = 256 * 1024

interface RouteOpts {
  kind: 'exact' | 'prefix'
  path: string
  handler: (req: any, res: any) => void
}
/**
 * 结构化的宿主上下文（只声明用到的部分）：刻意不从 `cordis` 取类型，
 * 这样本插件不需要任何 `@deepseek-ai/*` / cordis peer，也就不会遇到宿主版本漂移。
 */
interface AppContext {
  webServer: { register(opts: RouteOpts): () => void }
  effect(fn: () => (() => void) | void): void
}

export const name = 'dsh-avatar-plus'
export const inject = ['webServer']

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
const TEXT_HEADERS = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }

// 信任判据（三道）：
//  1. Host 必须是本机回环 —— 防 DNS rebinding；
//  2. 浏览器请求的 Origin 必须与 Host 同源 —— 防跨站 fetch/表单；
//  3. 浏览器请求的 Sec-Fetch-Site 必须是 same-origin / none —— 这一条连 <img>、<script>
//     这类不带 Origin 的简单请求也挡住（浏览器不允许页面伪造这个头）。
// 非浏览器客户端（curl / 本机脚本）不带这些头，按回环信任，与之前一致。
const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i

function trustedRequest(req: any): boolean {
  const { host = '', origin = '', 'sec-fetch-site': fetchSite = '' } = req.headers ?? {}
  if (typeof host !== 'string' || !LOCAL_HOST_RE.test(host)) return false
  const site = typeof fetchSite === 'string' ? fetchSite.toLowerCase() : ''
  if (site !== '' && site !== 'same-origin' && site !== 'none') return false
  if (origin === '') return true
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

function send(res: any, status: number, body: string | Buffer, headers: Record<string, string> = JSON_HEADERS): void {
  try {
    res.writeHead(status, { ...headers, ...(typeof body === 'string' ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}) })
    res.end(body)
  } catch {
    // 套接字已断开：忽略
  }
}

const sendJson = (res: any, status: number, payload: unknown): void => send(res, status, JSON.stringify(payload))

function respondError(res: any, err: unknown): void {
  // 413（请求体/图片超限）保留状态码，其余一律 400。
  const code = (err as any)?.statusCode === 413 ? 413 : 400
  sendJson(res, code, { ok: false, error: String((err as any)?.message ?? err) })
}

function readBody(req: any): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_UPLOAD_BYTES) {
        const err = Object.assign(new Error(`body exceeds ${MAX_UPLOAD_BYTES} bytes`), { statusCode: 413 })
        req.pause()
        reject(err)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolvePromise(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const readJson = async (req: any): Promise<any> => JSON.parse((await readBody(req)) || '{}')

function readSettings(): Settings {
  try {
    return sanitizeSettings(JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')), DEFAULT_SETTINGS)
  } catch {
    // 损坏的配置不静默丢弃：留一份 .bak 再回默认值。
    try {
      if (existsSync(SETTINGS_FILE)) renameSync(SETTINGS_FILE, SETTINGS_FILE + '.bak')
    } catch {
      // 备份失败也继续
    }
    return sanitizeSettings({}, DEFAULT_SETTINGS)
  }
}

function writeSettings(next: Settings): void {
  mkdirSync(DATA_DIR, { recursive: true })
  writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2) + '\n', 'utf8')
}

/** 数据目录里该种类的所有全局候选文件（按扩展名优先级）。 */
const avatarFilePaths = (kind: AvatarKind): string[] => avatarFileNames(kind).map((name) => join(DATA_DIR, name))

/** 某个会话该种类的所有候选文件。 */
const sessionFilePaths = (sessionId: string, kind: AvatarKind): string[] =>
  sessionAvatarNames(sessionId, kind).map((name) => join(DATA_DIR, name))

/** 路径必须在数据目录里、扩展名受支持、文件存在。 */
function usablePath(path: string): string | null {
  const resolved = resolve(path)
  const inDir = resolved.toLowerCase().startsWith(DATA_DIR_ABS.toLowerCase() + sep.toLowerCase())
  if (!inDir || !isSupportedExt(extname(resolved)) || !existsSync(resolved)) return null
  return resolved
}

/**
 * 该种类实际要返回的文件，按优先级：
 * settings 里的会话覆盖 → 数据目录里的会话上传图 → settings 里的全局路径 → 全局上传图 → null。
 * 刻意没有内置默认图：没上传就什么都不显示。
 */
function resolveAvatarPath(settings: Settings, kind: AvatarKind, sessionId: string | null): string | null {
  if (sessionId !== null) {
    const configured = settings.sessions?.[sessionId]?.[kind]
    if (typeof configured === 'string' && configured !== '') {
      const usable = usablePath(configured)
      if (usable !== null) return usable
    }
    const uploaded = sessionFilePaths(sessionId, kind).find((p) => existsSync(p))
    if (uploaded !== undefined) return uploaded
  }
  const configured = settings[kind].avatarPath
  if (configured) {
    const usable = usablePath(configured)
    if (usable !== null) return usable
  }
  return avatarFilePaths(kind).find((p) => existsSync(p)) ?? null
}

/** 该会话该种类是不是「有独立头像」（客户端据此显示"已设置"）。 */
function sessionHasAvatar(settings: Settings, sessionId: string, kind: AvatarKind): boolean {
  const configured = settings.sessions?.[sessionId]?.[kind]
  if (typeof configured === 'string' && configured !== '' && usablePath(configured) !== null) return true
  return sessionFilePaths(sessionId, kind).some((p) => existsSync(p))
}

/** 两侧是否已有可用头像：客户端据此决定渲不渲染，避免出现空头像框。 */
function avatarAvailability(settings: Settings, sessionId: string | null): Record<AvatarKind, boolean> {
  return {
    ai: resolveAvatarPath(settings, 'ai', sessionId) !== null,
    user: resolveAvatarPath(settings, 'user', sessionId) !== null,
  }
}

/** 会话覆盖摘要：id + 是否已设图（供设置面板列表用）。 */
function sessionSummaries(settings: Settings): Array<{ id: string; ai: boolean; user: boolean }> {
  return Object.keys(settings.sessions ?? {})
    .sort()
    .map((id) => ({ id, ai: sessionHasAvatar(settings, id, 'ai'), user: sessionHasAvatar(settings, id, 'user') }))
}

function appendDiag(line: unknown): void {
  try {
    mkdirSync(DATA_DIR, { recursive: true })
    if (existsSync(DIAG_FILE) && statSync(DIAG_FILE).size > DIAG_MAX_BYTES) {
      renameSync(DIAG_FILE, DIAG_FILE + '.1')
    }
    appendFileSync(DIAG_FILE, JSON.stringify(line) + '\n', 'utf8')
  } catch {
    // 诊断写不进去不影响功能
  }
}

/** 从 query 里取会话 id；非法就当没传（不退化成 400，页面不该因为别处传错而挂头像）。 */
function sessionOf(query: URLSearchParams): string | null {
  const raw = query.get('session')
  return raw !== null && isSessionId(raw) ? raw : null
}

export function apply(ctx: AppContext): void {
  mkdirSync(DATA_DIR, { recursive: true })
  const disposers: Array<() => void> = []

  /** 统一包装：信任检查 + 统一错误响应，路由体只写业务。 */
  const on = (path: string, handler: (req: any, res: any) => void | Promise<void>): void => {
    disposers.push(ctx.webServer.register({
      kind: 'exact',
      path,
      handler: (req: any, res: any) => {
        if (!trustedRequest(req)) return sendJson(res, 403, { ok: false, error: 'untrusted request origin' })
        Promise.resolve()
          .then(() => handler(req, res))
          .catch((err) => respondError(res, err))
      },
    }))
  }

  const settingsPayload = (settings: Settings, sessionId: string | null): unknown => ({
    ok: true,
    settings,
    available: avatarAvailability(settings, sessionId),
    session: sessionId,
    sessions: sessionSummaries(settings),
  })

  // ── 头像字节 ──
  on('/dsh-avatar-plus/avatar', (req, res) => {
    const query = new URL(req.url ?? '/', 'http://localhost').searchParams
    const kind = query.get('kind') ?? 'ai'
    if (!isAvatarKind(kind)) return sendJson(res, 400, { ok: false, error: 'invalid kind' })
    const path = resolveAvatarPath(readSettings(), kind, sessionOf(query))
    if (path === null) return send(res, 404, 'avatar unavailable', TEXT_HEADERS)
    const bytes = readFileSync(path)
    // URL 带版本号（?v=N），上传后自增 → 可以长期缓存。
    send(res, 200, bytes, {
      'Content-Type': contentTypeForExt(extname(path)),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Length': String(bytes.length),
    })
  })

  // ── 设置：GET 读 / POST 部分写 ──
  on('/dsh-avatar-plus/settings', async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 200, settingsPayload(readSettings(), sessionOf(new URL(req.url ?? '/', 'http://localhost').searchParams)))
    const patch = await readJson(req)
    const removed = readRemoveSessions(patch)
    const current = readSettings()
    const next = sanitizeSettings(patch, current)
    for (const id of removed) {
      delete next.sessions[id]
      for (const kind of ['ai', 'user'] as AvatarKind[]) {
        for (const file of sessionFilePaths(id, kind)) rmSync(file, { force: true })
      }
    }
    writeSettings(next)
    sendJson(res, 200, settingsPayload(next, sessionOf(new URL(req.url ?? '/', 'http://localhost').searchParams)))
  })

  // ── 上传头像（dataUrl base64；可指定会话）──
  on('/dsh-avatar-plus/avatar-upload', async (req, res) => {
    const { kind, dataUrl, sessionId } = (await readJson(req)) ?? {}
    if (!isAvatarKind(kind)) throw new Error('invalid kind')
    let session: string | null = null
    if (sessionId !== undefined && sessionId !== null && sessionId !== '') {
      if (!isSessionId(sessionId)) throw new Error('invalid sessionId')
      session = sessionId
    }
    const parsed = parseImageDataUrl(dataUrl)
    if (parsed === null) throw new Error('invalid dataUrl')
    const bytes = Buffer.from(parsed.base64, 'base64')
    if (bytes.length === 0) throw new Error('empty image')
    if (bytes.length > MAX_UPLOAD_BYTES) throw Object.assign(new Error(`image exceeds ${MAX_UPLOAD_BYTES} bytes`), { statusCode: 413 })

    const settings = readSettings()
    const target = session === null
      ? join(DATA_DIR, avatarFileStem(kind) + parsed.ext)
      : join(DATA_DIR, `session-${session}-${kind}${parsed.ext}`)
    // 同一种类的旧扩展名先清掉，避免两份文件互相遮蔽。
    for (const old of session === null ? avatarFilePaths(kind) : sessionFilePaths(session, kind)) rmSync(old, { force: true })
    writeFileSync(target, bytes)

    if (session === null) {
      settings[kind] = { ...settings[kind], avatarPath: target }
    } else {
      settings.sessions[session] = { ...(settings.sessions[session] ?? {}), [kind]: target }
    }
    writeSettings(settings)
    sendJson(res, 200, {
      ok: true,
      ext: parsed.ext,
      session,
      available: avatarAvailability(settings, session),
      sessions: sessionSummaries(settings),
    })
  })

  // ── 群聊时间线：父会话 + 它派出的子智能体会话 ──
  on('/dsh-avatar-plus/group', (req, res) => {
    const query = new URL(req.url ?? '/', 'http://localhost').searchParams
    const session = sessionOf(query)
    if (session === null) return sendJson(res, 400, { ok: false, error: 'missing or invalid session' })
    const group = readSettings().group
    const sinceRaw = Number(query.get('since'))
    const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : undefined
    const rev = query.get('rev') ?? undefined
    const scopeRaw = query.get('scope')
    const scope = scopeRaw === 'agents' || scopeRaw === 'main' ? scopeRaw : undefined
    const payload = readGroup(session, {
      maxEvents: group.maxEvents,
      mainText: group.mainText,
      agentText: group.agentText,
      userText: group.userText,
      textMax: group.textMax,
    }, since, rev, scope)
    sendJson(res, 200, { ok: true, ...payload })
  })

  // ── 子智能体清单（设置页起名字用；只扫父会话）──
  on('/dsh-avatar-plus/agents', (req, res) => {
    const session = sessionOf(new URL(req.url ?? '/', 'http://localhost').searchParams)
    if (session === null) return sendJson(res, 400, { ok: false, error: 'missing or invalid session' })
    sendJson(res, 200, { ok: true, session, children: readAgents(session) })
  })

  // ── 客户端诊断（排查"当前会话 id 是什么 / 装饰了几行"）──
  on('/dsh-avatar-plus/diag', async (req, res) => {
    const payload = await readJson(req)
    appendDiag({ at: new Date().toISOString(), ...(payload && typeof payload === 'object' ? payload : { value: payload }) })
    sendJson(res, 200, { ok: true })
  })

  ctx.effect(() => () => {
    for (const dispose of disposers) dispose()
  })
}
