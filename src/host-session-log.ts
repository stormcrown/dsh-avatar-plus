/**
 * Host 半：读会话日志（session.v4.jsonl.zstd）并整理成「群聊」时间线。
 *
 * 日志是追加写的多帧 zstd，所以这里做**增量读**：
 * 每个会话缓存「已消费到的字节位置 + 已解析的记录」，下次只解新增的帧。
 * 第一次读大日志要 1–2 秒（31MB ≈ 2s），之后每次刷新只处理新增部分（毫秒级）。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { decompressZstdFrames } from './host-zstd.js'
import { isSessionId } from './pure/avatars.js'
import { buildGroupFeed, collectSubagents, type GroupEntry, type GroupLimits } from './pure/group.js'

const SESSIONS_ROOT = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'sessions')

/** 父会话最多保留多少条记录（滚动窗口，控制内存）。 */
const PARENT_WINDOW = 60000
/** 子会话最多保留多少条记录。 */
const CHILD_WINDOW = 20000
/** 缓存多少个会话（父 + 子 + 最近打开过的）。 */
const CACHE_MAX = 32

interface LoadedLog {
  path: string
  size: number
  offset: number
  records: unknown[]
}

const logs = new Map<string, LoadedLog>()

/** 找出某个会话的日志文件：`sessions/<workspace>/<id>/session.v4.jsonl[.zstd]`。 */
export function sessionLogPath(sessionId: string): string | null {
  if (!isSessionId(sessionId)) return null
  let workspaces: string[]
  try {
    workspaces = readdirSync(SESSIONS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return null
  }
  for (const workspace of workspaces) {
    const dir = join(SESSIONS_ROOT, workspace, sessionId)
    const compressed = join(dir, 'session.v4.jsonl.zstd')
    if (existsSync(compressed)) return compressed
    const plain = join(dir, 'session.v4.jsonl')
    if (existsSync(plain)) return plain
  }
  return null
}

function cacheKey(sessionId: string): string {
  return sessionId
}

/** 把一段文本按行解析成记录，接到 `target` 上（跳过坏行）。 */
function appendLines(target: unknown[], text: string): number {
  if (text === '') return 0
  let added = 0
  for (const line of text.split(/\r?\n/)) {
    if (line === '') continue
    try { target.push(JSON.parse(line)); added += 1 } catch { /* 跳过坏行 */ }
  }
  return added
}

/**
 * 读一个会话的记录（增量 + 滚动窗口）。
 * @returns records 当前窗口内的记录；appended 本次新增多少条；size 文件当前大小
 */
export function loadSessionLog(sessionId: string, window: number, coldMaxFrames?: number): { records: unknown[]; appended: number; size: number } {
  const empty = { records: [] as unknown[], appended: 0, size: 0 }
  const path = sessionLogPath(sessionId)
  if (path === null) { logs.delete(cacheKey(sessionId)); return empty }
  let stat
  try { stat = statSync(path) } catch { return empty }
  const key = cacheKey(sessionId)
  let entry = logs.get(key)
  // 文件换了 / 变小了（重建日志）→ 丢掉缓存重来
  if (entry === undefined || entry.path !== path || stat.size < entry.offset) {
    entry = { path, size: 0, offset: 0, records: [] }
    logs.delete(key)
    logs.set(key, entry)
  } else {
    // 命中就挪到队尾（LRU），否则父会话会被子会话挤掉、每次都要重读 31MB
    logs.delete(key)
    logs.set(key, entry)
  }
  if (stat.size === entry.size) return { records: entry.records, appended: 0, size: stat.size }

  let raw: Buffer
  try { raw = readFileSync(path) } catch { return { records: entry.records, appended: 0, size: entry.size } }
  // 冷启动只解文件末尾若干帧：大日志（几十 MB）全解要好几秒，而首次构建也只用尾部窗口
  const cold = entry.offset === 0 && coldMaxFrames !== undefined
  let added = raw.length > entry.offset
    ? decompressZstdFrames(raw, cold ? { maxFrames: coldMaxFrames } : { start: entry.offset })
    : { text: '', end: entry.offset }
  // 文件被重写过（不是往后追加）：帧头对不上、拿到 0 条 → 整个重读一遍
  if (added.text === '' && raw.length > entry.offset) {
    entry.offset = 0
    entry.records.length = 0
    added = decompressZstdFrames(raw, coldMaxFrames !== undefined ? { maxFrames: coldMaxFrames } : {})
  }
  const appended = appendLines(entry.records, added.text)
  entry.offset = added.end
  entry.size = stat.size
  if (entry.records.length > window) entry.records.splice(0, entry.records.length - window)
  // 超过上限删最久没用的那个（不动当前会话）
  if (logs.size > CACHE_MAX) {
    for (const candidate of logs.keys()) {
      if (candidate !== key) { logs.delete(candidate); break }
    }
  }
  return { records: entry.records, appended, size: stat.size }
}

/** 只列子智能体（给设置页起名字用，不读子会话日志）。 */
export function readAgents(sessionId: string): Array<{ childId: string; label: string }> {
  const parent = loadSessionLog(sessionId, PARENT_WINDOW, PARENT_COLD_FRAMES)
  return collectSubagents(parent.records as any).map((ref) => ({ childId: ref.childId, label: ref.label }))
}

/** 每个会话已构建好的时间线（增量追加，不每次全量重建）。 */
interface FeedState {
  rev: string
  entries: GroupEntry[]
}

const feeds = new Map<string, FeedState>()
/** 首次构建只看父会话尾部这么多条（大日志全量推导太慢）。 */
const INITIAL_PARENT_SLICE = 20000
/** 首次构建每个子会话看尾部这么多条。 */
const INITIAL_CHILD_SLICE = 3000
/** 增量重建时向前多带一点，避免「派活」和「汇报」被切在两次刷新之间。 */
const OVERLAP_PARENT = 500
const OVERLAP_CHILD = 200
/** 每个会话最多留多少条已构建条目。 */
const FEED_MAX = 6000
/** 冷启动：父会话必须全读（派活记录可能在很久以前），子会话只解末尾若干帧。 */
const PARENT_COLD_FRAMES: number | undefined = undefined
const CHILD_COLD_FRAMES: number | undefined = 300

function entryKey(entry: GroupEntry): string {
  return `${entry.time}|${entry.role}|${entry.kind}|${entry.childId ?? ''}|${entry.text.slice(0, 32)}`
}

/**
 * 给「首次构建」取一段记录：尾部窗口 + 所有派活记录附近的一小段。
 * 派活/汇报（tool/call、team/member、subagent/catalog、tool/result）可能在很久以前，
 * 只取尾部会把它们丢掉；这里把 catalog 前后几条也带上。
 */
function sliceForFeed(records: unknown[], tailSize: number): unknown[] {
  const tailStart = Math.max(0, records.length - tailSize)
  if (tailStart === 0) return records
  const keep = new Set<number>()
  for (let index = tailStart; index < records.length; index += 1) keep.add(index)
  for (let index = 0; index < records.length; index += 1) {
    const type = (records[index] as { type?: unknown }).type
    if (type !== 'subagent/catalog' && type !== 'team/member') continue
    const from = Math.max(0, index - 6)
    const to = Math.min(records.length - 1, index + 2)
    for (let cursor = from; cursor <= to; cursor += 1) keep.add(cursor)
  }
  const indices = [...keep].sort((left, right) => left - right)
  return indices.map((index) => records[index])
}
export interface GroupPayload {
  session: string
  children: Array<{ childId: string; label: string }>
  entries: GroupEntry[]
  /** 这次请求时整棵树的版本（父 + 子日志大小）；客户端下次带回来判断有没有变。 */
  rev: string
  /** 同 rev（给不认识的客户端兜底）。 */
  revision: string
  /** 客户端带的 rev 与当前一致时为 true（什么都不用做）。 */
  unchanged: boolean
  /** 读到几条父会话记录（排查用）。 */
  records: number
}

/**
 * 组装某个会话的群聊时间线（父会话 + 它派出的子智能体会话）。
 * @param since 只返回时间大于它的条目（增量刷新用）
 * @param clientRev 客户端手里的 rev；一致就早返回
 */
export function readGroup(
  sessionId: string,
  limits?: Partial<GroupLimits>,
  since?: number,
  clientRev?: string,
  scope?: 'agents' | 'main',
): GroupPayload {
  const parent = loadSessionLog(sessionId, PARENT_WINDOW, PARENT_COLD_FRAMES)
  appendedCounts.set(sessionId, parent.appended)
  const refs = collectSubagents(parent.records as any)
  const children: Record<string, unknown[]> = {}
  const sizes: string[] = [String(parent.size)]
  for (const ref of refs) {
    const child = loadSessionLog(ref.childId, CHILD_WINDOW, CHILD_COLD_FRAMES)
    children[ref.childId] = child.records
    appendedCounts.set(ref.childId, child.appended)
    sizes.push(String(child.size))
  }
  const rev = sizes.join('-')
  if (clientRev !== undefined && clientRev === rev) {
    return {
      session: sessionId,
      children: refs.map((ref) => ({ childId: ref.childId, label: ref.label })),
      entries: [],
      rev,
      revision: rev,
      unchanged: true,
      records: parent.records.length,
    }
  }
  const childAppended: Record<string, number> = {}
  for (const ref of refs) childAppended[ref.childId] = loadAppended(ref.childId)
  const appended = parent.appended + Object.values(childAppended).reduce((sum, n) => sum + n, 0)
  const state = feeds.get(sessionId)
  let entries: GroupEntry[]
  if (state === undefined) {
    // 首次：只从尾部窗口推导，避免 31MB 日志全量计算（6 秒+）
    const parentSlice = sliceForFeed(parent.records, INITIAL_PARENT_SLICE)
    const childSlices: Record<string, unknown[]> = {}
    for (const ref of refs) childSlices[ref.childId] = (children[ref.childId] ?? []).slice(-INITIAL_CHILD_SLICE)
    entries = buildGroupFeed(parentSlice as any, childSlices as any, limits)
    feeds.set(sessionId, { rev, entries })
  } else if (appended > 0) {
    // 增量：只拿新增记录 + 一小段重叠窗口重新推导，再按 key 合并
    // 注意必须带上「派活记录周边」，否则这段里没有 subagent/catalog，子智能体的发言会整段丢掉
    const parentSlice = sliceForFeed(parent.records, parent.appended + OVERLAP_PARENT)
    const childSlices: Record<string, unknown[]> = {}
    for (const ref of refs) {
      const slice = children[ref.childId] ?? []
      childSlices[ref.childId] = slice.slice(-((childAppended[ref.childId] ?? 0) + OVERLAP_CHILD))
    }
    const fresh = buildGroupFeed(parentSlice as any, childSlices as any, limits)
    const seen = new Set(state.entries.map(entryKey))
    const merged = [...state.entries]
    for (const item of fresh) {
      const key = entryKey(item)
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(item)
    }
    merged.sort((left, right) => left.time - right.time)
    state.entries = merged.length > FEED_MAX ? merged.slice(merged.length - FEED_MAX) : merged
    state.rev = rev
    entries = state.entries
  } else {
    if (state.rev !== rev) state.rev = rev
    entries = state.entries
  }

  const onlyAgents = scope === 'agents'
  const onlyMain = scope === 'main'
  const sliced = entries.filter((item) => {
    if (since !== undefined && item.time <= since) return false
    if (onlyAgents && item.role !== 'subagent' && item.role !== 'event') return false
    if (onlyMain && item.role !== 'main' && item.role !== 'user') return false
    return true
  })
  return {
    session: sessionId,
    children: refs.map((ref) => ({ childId: ref.childId, label: ref.label })),
    entries: sliced,
    rev,
    revision: rev,
    unchanged: false,
    records: parent.records.length,
  }
}

/** 上一次 loadSessionLog 对某个会话新增了多少条（增量重建用）。 */
const appendedCounts = new Map<string, number>()
function loadAppended(sessionId: string): number {
  return appendedCounts.get(sessionId) ?? 0
}
