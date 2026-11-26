/**
 * 「群聊」视图的纯逻辑：把父会话 + 子智能体会话的日志记录，整理成一条时间线。
 * 无 node: / DOM 依赖，Host 读日志后调它，单测也直接喂记录。
 *
 * 日志里用到的记录（session.v4.jsonl，均为 `{type, time, data}`）：
 *   assistant/message   data.message.content[] 里 {type:'text'|'reasoning'|'tool-call'}
 *   tool/call           data.name / data.callId / data.arguments(JSON 字符串)
 *   subagent/catalog    data.childId / data.label —— 紧跟在 subagent 调用后面
 *   tool/result         data.toolCallId / data.content[] {type:'text', text}
 *   user/message        data.content[] / data.source.kind
 */

/** 一条群聊消息。 */
export interface GroupEntry {
  /** 时间线排序键（毫秒）。 */
  time: number
  /** 说话的是谁：主 AI / 某个子智能体 / 系统事件。 */
  role: 'main' | 'subagent' | 'user' | 'event'
  /** 显示名（子智能体用它的 label / 描述）。 */
  name: string
  /** 子智能体的会话 id（用来取自定义头像；主 AI 为 null）。 */
  childId: string | null
  /** 消息类型：正文 / 派活 / 汇报。 */
  kind: 'text' | 'task' | 'report'
  /** 正文（已截断）。 */
  text: string
}

/** 单条消息正文上限（字符）。 */
export const GROUP_TEXT_MAX = 1600
/** 整条时间线上限（条）。 */
export const GROUP_ENTRY_MAX = 400
/** 主 AI 正文最多保留多少条（取最近的）。 */
export const GROUP_MAIN_TEXT_MAX = 80
/** 每个子智能体正文最多保留多少条（取最近的）。 */
export const GROUP_CHILD_TEXT_MAX = 24
/** 我自己的话最多保留多少条（取最近的）。 */
export const GROUP_USER_TEXT_MAX = 30
/** 派活/汇报这类事件最多保留多少条。 */
export const GROUP_EVENT_MAX = 120
/** 子智能体数量上限（防止一次拉太多会话）。 */
export const GROUP_CHILD_MAX = 24

/** 时间线窗口（可由设置覆盖）。 */
export interface GroupLimits {
  maxEvents: number
  mainText: number
  agentText: number
  userText: number
  textMax: number
}

export const DEFAULT_GROUP_LIMITS: GroupLimits = {
  maxEvents: GROUP_EVENT_MAX,
  mainText: GROUP_MAIN_TEXT_MAX,
  agentText: GROUP_CHILD_TEXT_MAX,
  userText: GROUP_USER_TEXT_MAX,
  textMax: GROUP_TEXT_MAX,
}

interface Recordish {
  type?: unknown
  time?: unknown
  data?: unknown
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function truncate(text: string, max = GROUP_TEXT_MAX): string {
  const trimmed = text.trim()
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max) + '…'
}

/** 从 assistant/message 里取「说出来的话」（只要 text 块，不要 reasoning / tool-call）。 */
/** 取「说出来的话」的原始文本（不截断；调用方按需 truncate，去重也在原文上做）。 */
function assistantTexts(record: Recordish): string[] {
  const message = isRecord(record.data) && isRecord(record.data.message) ? record.data.message : null
  const content = isRecord(message) && Array.isArray(message.content) ? message.content : []
  const out: string[] = []
  for (const block of content) {
    if (!isRecord(block) || block.type !== 'text') continue
    const text = textOf(block.text).trim()
    if (text !== '') out.push(text)
  }
  return out
}

/** 取 tool/result 的文本正文（正文在 data.message.content 里；个别版本在 data.content）。 */
function resultText(record: Recordish, textMax = GROUP_TEXT_MAX): string {
  const data = isRecord(record.data) ? record.data : {}
  const message = isRecord(data.message) ? data.message : {}
  const content = Array.isArray(message.content) ? message.content : Array.isArray(data.content) ? data.content : []
  const parts: string[] = []
  for (const block of content) {
    if (isRecord(block) && block.type === 'text') parts.push(textOf(block.text))
  }
  return truncate(parts.join('\\n'), textMax)
}

/**
 * 解析「派活」类工具调用的参数。
 * 兼容多种工具：`subagent`（description + prompt）、`spawn_teammate`（name + description + prompt）。
 * 标签优先用 description（人话），其次 name，最后兜底。
 */
function subagentArgs(raw: unknown): { label: string; prompt: string } {
  const text = textOf(raw)
  if (text === '') return { label: '子智能体', prompt: '' }
  try {
    const parsed = JSON.parse(text)
    if (!isRecord(parsed)) return { label: '子智能体', prompt: '' }
    const label = [parsed.description, parsed.name, parsed.type]
      .map((item) => textOf(item))
      .find((item) => item !== '') ?? '子智能体'
    return { label: truncate(label).replace(/\n/g, ' '), prompt: truncate(textOf(parsed.prompt)) }
  } catch {
    return { label: '子智能体', prompt: '' }
  }
}

/** 哪些工具算「派活」：subagent*、spawn_*（agent-team 的 spawn_teammate）等；带 prompt 的也算。 */
const SPAWN_TOOL_RE = /^(subagent|spawn_|delegate)/i

/** 父会话里出现过哪些子智能体（callId → 会话 id / 名字）。 */
export interface SubagentRef {
  callId: string
  childId: string
  label: string
  /** catalog 记录的时间（没有 tool/call 时用来定位"派活"这条）。 */
  time: number
}

/**
 * 从父会话记录里找出所有 subagent 调用及其子会话 id。
 * 只依赖 `tool/call` 与紧随其后的 `subagent/catalog`（日志里就是这样成对写入的）。
 */
export function collectSubagents(parentRecords: readonly Recordish[]): SubagentRef[] {
  const calls: Array<{ callId: string; label: string }> = []
  const catalogs: Array<{ childId: string; label: string; time: number }> = []
  /** team/member 记录：老会话（agent-team）里 childId ↔ 名字/描述的权威来源。 */
  const teamLabels = new Map<string, string>()
  for (const record of parentRecords) {
    if (record.type === 'tool/call') {
      const data = isRecord(record.data) ? record.data : {}
      const name = textOf(data.name)
      const args = subagentArgs(data.arguments)
      // 名字像派活工具，或者参数里带 prompt，都当成一次派活
      if (!SPAWN_TOOL_RE.test(name) && args.prompt === '') continue
      const callId = textOf(data.callId)
      if (callId !== '') calls.push({ callId, label: args.label })
      continue
    }
    if (record.type === 'team/member') {
      const data = isRecord(record.data) ? record.data : {}
      const member = isRecord(data.member) ? data.member : {}
      const id = textOf(member.id)
      if (id === '') continue
      const label = textOf(member.description) || textOf(member.name)
      if (label !== '') teamLabels.set(id, truncate(label).replace(/\n/g, ' '))
      continue
    }
    if (record.type !== 'subagent/catalog') continue
    const data = isRecord(record.data) ? record.data : {}
    const childId = textOf(data.childId)
    if (childId === '') continue
    catalogs.push({ childId, label: truncate(textOf(data.label)).replace(/\n/g, ' '), time: Number(record.time) || 0 })
  }

  // 一次 assistant 消息里可以并发派活（tc1、tc2、然后 catalog1、catalog2），
  // 所以不能"看见 catalog 就配最后那个 call"：按标签优先、序号兜底来配对。
  const refs: SubagentRef[] = []
  const used = new Set<number>()
  const seen = new Set<string>()
  for (const catalog of catalogs) {
    if (seen.has(catalog.childId)) continue
    seen.add(catalog.childId)
    let index = calls.findIndex((call, i) => !used.has(i) && call.label !== '' && call.label === catalog.label)
    if (index < 0) index = calls.findIndex((_, i) => !used.has(i))
    const teamLabel = teamLabels.get(catalog.childId) ?? ''
    const label = catalog.label !== '' ? catalog.label : teamLabel !== '' ? teamLabel : calls[index]?.label ?? '子智能体'
    // 找不到对应的 tool/call（迁移/老工具）也要保留这条：这样至少能看到子智能体的发言
    if (index >= 0) used.add(index)
    refs.push({
      callId: index >= 0 ? calls[index].callId : '',
      childId: catalog.childId,
      label,
      time: catalog.time,
    })
  }
  return refs.slice(0, GROUP_CHILD_MAX)
}

/**
 * 组时间线：主 AI 的正文 + 派活 + 子智能体的正文 + 汇报。
 * @param parentRecords 父会话记录（按日志顺序）
 * @param childRecords  子会话 id → 它的记录
 */
export function buildGroupFeed(
  parentRecords: readonly Recordish[],
  childRecords: Readonly<Record<string, readonly Recordish[]>>,
  options?: Partial<GroupLimits>,
): GroupEntry[] {
  const limits: GroupLimits = { ...DEFAULT_GROUP_LIMITS, ...(options ?? {}) }
  const refs = collectSubagents(parentRecords)
  const byCall = new Map(refs.map((ref) => [ref.callId, ref]))
  const entries: GroupEntry[] = []
  let open: SubagentRef | null = null
  let lastText = ''

  for (const record of parentRecords) {
    const time = Number(record.time) || 0
    if (record.type === 'tool/call') {
      const data = isRecord(record.data) ? record.data : {}
      const name = textOf(data.name)
      const callId = textOf(data.callId)
      const ref = callId === '' ? undefined : byCall.get(callId)
      const args = subagentArgs(data.arguments)
      if ((SPAWN_TOOL_RE.test(name) || args.prompt !== '') && ref !== undefined) {
        open = ref
        entries.push({
          time,
          role: 'event',
          name: ref.label,
          childId: ref.childId,
          kind: 'task',
          text: args.prompt === '' ? `派活：${ref.label}` : `派活：${ref.label}\n${args.prompt}`,
        })
      } else {
        open = null
      }
      continue
    }
    if (record.type === 'tool/result') {
      const data = isRecord(record.data) ? record.data : {}
      const message = isRecord(data.message) ? data.message : {}
      const callId = textOf(message.toolCallId) || textOf(data.toolCallId)
      const ref = callId === '' ? undefined : byCall.get(callId)
      if (ref !== undefined) {
        const text = resultText(record, limits.textMax)
        if (text !== '') {
          entries.push({ time, role: 'subagent', name: ref.label, childId: ref.childId, kind: 'report', text })
        }
        open = null
      }
      continue
    }
    if (record.type === 'user/message') {
      const data = isRecord(record.data) ? record.data : {}
      const source = isRecord(data.source) ? data.source : {}
      const sourceKind = textOf(source.kind)
      // 只收真人说的话；system-reminder / runtime-context 这些注入不算
      if (sourceKind === 'user') {
        const content = Array.isArray(data.content) ? data.content : []
        const text = truncate(content.map((block) => (isRecord(block) && block.type === 'text' ? textOf(block.text) : '')).join('\n'))
        if (text !== '') entries.push({ time, role: 'user', name: '', childId: null, kind: 'text', text })
      }
      continue
    }
    if (record.type === 'assistant/message') {
      for (const raw of assistantTexts(record)) {
        if (raw === lastText) continue
        lastText = raw
        entries.push({ time, role: 'main', name: '主 AI', childId: null, kind: 'text', text: truncate(raw, limits.textMax) })
      }
    }
  }

  // 没有对应 tool/call 的（迁移/老工具）：补一条"派活"，保证时间线上知道他什么时候被叫来
  for (const ref of refs) {
    if (ref.callId !== '') continue
    entries.push({ time: ref.time, role: 'event', name: ref.label, childId: ref.childId, kind: 'task', text: `派活：${ref.label}` })
  }

  // 子智能体自己的正文：按时间并进来（只取它们说的话，不取思考）
  for (const ref of refs) {
    const records = childRecords[ref.childId] ?? []
    for (const record of records) {
      if (record.type !== 'assistant/message') continue
      for (const raw of assistantTexts(record)) {
        entries.push({ time: Number(record.time) || 0, role: 'subagent', name: ref.label, childId: ref.childId, kind: 'text', text: truncate(raw, limits.textMax) })
      }
    }
  }

  entries.sort((left, right) => left.time - right.time)

  // 大会话里正文太多会把"派活/汇报"挤出窗口：事件全留，正文按人限量取最近的。
  const events = entries.filter((item) => item.kind !== 'text').slice(-limits.maxEvents)
  const texts = entries.filter((item) => item.kind === 'text')
  const perRole = new Map<string, number>()
  const keptTexts: GroupEntry[] = []
  for (let i = texts.length - 1; i >= 0; i -= 1) {
    const item = texts[i]
    const key = `${item.role}:${item.childId ?? 'main'}`
    const cap = item.role === 'main' ? limits.mainText : item.role === 'user' ? limits.userText : limits.agentText
    const used = perRole.get(key) ?? 0
    if (used >= cap) continue
    perRole.set(key, used + 1)
    keptTexts.push(item)
  }
  const merged = [...events, ...keptTexts].sort((left, right) => left.time - right.time)
  // 事件已经在 limits.maxEvents 里单独限量，这里不再整体截断（否则会又把派活/汇报挤掉）
  return merged
}
