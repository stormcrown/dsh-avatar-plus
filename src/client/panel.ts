/**
 * 设置面板「头像」一页：
 *  - 全局：AI / 用户各一张卡片（显示 / 上传 / 裁切 / 尺寸 / 形状）+ 插件总开关；
 *  - 当前会话：给这个对话（或它打开的子智能体会话）单独设 AI / 用户头像；
 *  - 已配置会话列表：逐条预览 + 删除。
 */
import { createElement as h, useEffect, useState, type ChangeEvent } from 'react'
import {
  API,
  clearSession,
  getAvatarVersion,
  getCurrentSessionId,
  getSessionSummaries,
  getSettings,
  hasAvatar,
  loadSettings,
  notify,
  reportDiag,
  saveSettings,
  subscribe,
  uploadAvatar,
  type SessionSummary,
} from './state.js'
import {
  AVATAR_MAX,
  AVATAR_MIN,
  AVATAR_SHAPES,
  HOVER_MAX,
  HOVER_MIN,
  DEFAULT_GROUP_PALETTE,
  DEFAULT_GROUP_PALETTE_LIGHT,
  GROUP_AGENT_MAX,
  GROUP_AGENT_MIN,
  GROUP_AVATAR_MAX,
  GROUP_AVATAR_MIN,
  GROUP_PAGE_MAX,
  GROUP_PAGE_MIN,
  GROUP_NAME_MAX,
  GROUP_NAME_MIN,
  GROUP_RATIO_MAX,
  GROUP_RATIO_MIN,
  GROUP_EVENTS_MAX,
  GROUP_EVENTS_MIN,
  GROUP_MAIN_MAX,
  GROUP_MAIN_MIN,
  GROUP_TEXT_MAX_LIMIT,
  GROUP_TEXT_MIN,
  GROUP_USER_MAX,
  GROUP_USER_MIN,
  GROUP_FONT_MAX,
  GROUP_FONT_MIN,
  GROUP_FONT_NAME_MAX,
  GROUP_FONT_PRESETS,
  GROUP_WIDTH_MAX,
  GROUP_WIDTH_MIN,
  clampSize,
  sanitizeFontName,
  type AvatarShape,
  type GroupSettings,
  type KindSettings,
  type GroupPalette,
  type NamesSettings,
} from '../pure/settings.js'
import { decorateStats } from './dom-layer.js'
import type { AvatarKind } from '../pure/avatars.js'
import { CropDialog } from './crop.js'

const SHAPE_LABEL: Record<AvatarShape, string> = { circle: '圆形', square: '方形' }
const KIND_LABEL: Record<AvatarKind, string> = { ai: 'AI 头像', user: '用户头像' }

/** 订阅式读取设置：任何 notify 都让面板重渲染。 */
function useSettings(): ReturnType<typeof getSettings> {
  const [, force] = useState(0)
  useEffect(() => subscribe(() => force((n) => n + 1)), [])
  return getSettings()
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return h('label', { className: 'dsh-av-toggle' },
    h('input', { type: 'checkbox', checked, onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.checked) }),
    h('span', { className: 'track' }),
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children?: any }) {
  return h('div', { className: 'dsh-av-row' },
    h('div', null,
      h('div', { className: 'dsh-av-label' }, label),
      hint ? h('div', { className: 'dsh-av-hint' }, hint) : null,
    ),
    h('div', { className: 'dsh-av-group' }, children),
  )
}

/** 拼一张预览图 URL（可指定会话；不指定就是全局）。 */
function previewSrc(kind: AvatarKind, version: number, sessionId?: string): string {
  const params = new URLSearchParams({ kind, v: String(version) })
  if (sessionId !== undefined) params.set('session', sessionId)
  return `${API}/avatar?${params.toString()}`
}

interface CropTarget {
  kind: AvatarKind
  sessionId?: string
  title: string
  src: string
}

interface AvatarCardProps {
  kind: AvatarKind
  title: string
  hint: string
  config: KindSettings
  onPick: (kind: AvatarKind) => void
  onStatus: (message: string) => void
  /** 群聊页里这一侧的默认显示名。 */
  nameValue: string
  namePlaceholder: string
  nameHint: string
  onNameChange: (value: string) => void
}

function AvatarCard({ kind, title, hint, config, onPick, onStatus, nameValue, namePlaceholder, nameHint, onNameChange }: AvatarCardProps) {
  const available = hasAvatar(kind)
  const size = clampSize(config.avatarSize)

  /** 只提交这一侧的字段，其余沿用当前值。 */
  const patch = (next: Partial<KindSettings>): void => {
    const merged = { ...config, ...next }
    saveSettings(kind === 'ai' ? { ai: merged } : { user: merged })
  }

  return h('div', { className: 'dsh-av-card' },
    h('div', { className: 'dsh-av-card-head' },
      h('div', null,
        h('div', { className: 'dsh-av-card-title' }, title),
        h('div', { className: 'dsh-av-card-hint' }, hint),
      ),
      available
        ? h('img', {
            className: 'dsh-av-preview',
            'data-shape': config.shape,
            alt: title + '预览',
            src: previewSrc(kind, getAvatarVersion(kind)),
          })
        : h('div', { className: 'dsh-av-preview dsh-av-preview-empty', 'data-shape': config.shape }, '未上传'),
    ),
    h(Row, { label: '显示头像', hint: config.showAvatar ? '当前显示' : '当前隐藏' },
      h(Toggle, { checked: config.showAvatar, onChange: (v) => patch({ showAvatar: v }) }),
    ),
    h(Row, { label: '名字', hint: nameHint },
      h('input', {
        className: 'dsh-av-input', type: 'text', placeholder: namePlaceholder, maxLength: 40,
        value: nameValue,
        onChange: (e: ChangeEvent<HTMLInputElement>) => onNameChange(e.target.value),
      }),
    ),
    h(Row, { label: '上传图片', hint: '选了图会先裁切，再保存' },
      h('span', { className: 'dsh-av-btn', onClick: () => { onStatus(''); onPick(kind) } }, '选择图片'),
    ),
    h(Row, { label: '头像大小', hint: `${AVATAR_MIN} – ${AVATAR_MAX} px` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: AVATAR_MIN, max: AVATAR_MAX, step: 1,
        value: size,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ avatarSize: clampSize(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: AVATAR_MIN, max: AVATAR_MAX, step: 1,
        value: size,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= AVATAR_MIN && n <= AVATAR_MAX) patch({ avatarSize: clampSize(e.target.value) }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, size + ' px'),
    ),
    h(Row, { label: '头像框形状', hint: '默认圆形' },
      h('div', { className: 'dsh-av-seg' },
        AVATAR_SHAPES.map((shape) => h('button', {
          key: shape,
          type: 'button',
          className: 'dsh-av-seg-btn' + (config.shape === shape ? ' active' : ''),
          onClick: () => patch({ shape }),
        }, SHAPE_LABEL[shape])),
      ),
    ),
  )
}

/** 当前会话卡片：给这个对话单独设 AI / 用户头像。 */
function SessionCard({ onPick, onStatus }: { onPick: (target: CropTarget) => void; onStatus: (m: string) => void }) {
  const settings = useSettings()
  const sessionId = getCurrentSessionId()
  const summaries = getSessionSummaries()
  const current = summaries.find((item) => item.id === sessionId)

  const pickFor = (kind: AvatarKind): void => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/webp,image/gif'
    input.onchange = () => {
      const file = input.files && input.files[0]
      if (!file) return
      const reader = new FileReader()
      reader.onload = () => onPick({
        kind,
        sessionId,
        title: `${KIND_LABEL[kind]}（会话 ${sessionId.slice(0, 12)}…）`,
        src: String(reader.result),
      })
      reader.readAsDataURL(file)
    }
    input.click()
  }

  const clearKind = (kind: AvatarKind): void => {
    saveSettings({ sessions: { [sessionId]: { [kind]: null } } })
    onStatus('')
  }

  if (sessionId === '') {
    return h('div', { className: 'dsh-av-card' },
      h('div', { className: 'dsh-av-card-title' }, '当前会话'),
      h('div', { className: 'dsh-av-card-hint' }, '先打开一个对话，这一栏会显示它的会话 id，并可单独设置头像。'),
    )
  }

  return h('div', { className: 'dsh-av-card' },
    h('div', { className: 'dsh-av-card-head' },
      h('div', null,
        h('div', { className: 'dsh-av-card-title' }, '当前会话'),
        h('div', { className: 'dsh-av-card-hint' }, '只作用于这个对话；子智能体是独立会话，切到它的视图再设置即可。'),
      ),
      h('code', { className: 'dsh-av-sid', title: sessionId }, sessionId),
    ),
    (['ai', 'user'] as AvatarKind[]).map((kind) => {
      const own = current?.[kind] === true
      return h(Row, {
        key: kind,
        label: KIND_LABEL[kind],
        hint: own ? '本会话独立头像' : '继承全局',
      },
        own
          ? h('img', {
              className: 'dsh-av-preview dsh-av-preview-sm',
              'data-shape': settings[kind].shape,
              alt: KIND_LABEL[kind],
              src: previewSrc(kind, getAvatarVersion(kind), sessionId),
            })
          : null,
        h('span', { className: 'dsh-av-btn', onClick: () => pickFor(kind) }, own ? '更换' : '单独设置'),
        own
          ? h('span', { className: 'dsh-av-btn dsh-av-btn-quiet', onClick: () => clearKind(kind) }, '恢复继承')
          : null,
      )
    }),
    current === undefined
      ? null
      : h(Row, { label: '清除本会话', hint: '把这一会话的独立头像全删掉，回到全局' },
          h('span', { className: 'dsh-av-btn dsh-av-btn-danger', onClick: () => { clearSession(sessionId); onStatus('') } }, '全部清除'),
        ),
  )
}

/** 已配置会话列表。 */
function SessionList({ onStatus }: { onStatus: (m: string) => void }) {
  useSettings()
  const summaries: SessionSummary[] = getSessionSummaries()
  if (summaries.length === 0) return null
  return h('div', { className: 'dsh-av-card' },
    h('div', { className: 'dsh-av-card-title' }, `已配置的会话（${summaries.length}）`),
    summaries.map((item) => h('div', { key: item.id, className: 'dsh-av-session-row' },
      h('code', { className: 'dsh-av-sid', title: item.id }, item.id),
      h('div', { className: 'dsh-av-group' },
        item.ai ? h('img', { className: 'dsh-av-preview dsh-av-preview-xs', 'data-shape': 'circle', alt: 'AI 头像', src: previewSrc('ai', getAvatarVersion('ai'), item.id) }) : null,
        item.user ? h('img', { className: 'dsh-av-preview dsh-av-preview-xs', 'data-shape': 'circle', alt: '用户头像', src: previewSrc('user', getAvatarVersion('user'), item.id) }) : null,
        h('span', { className: 'dsh-av-btn dsh-av-btn-quiet', onClick: () => { clearSession(item.id); onStatus('') } }, '删除'),
      ),
    )),
  )
}

/** 群聊页外观：头像大小 / 字号 / 字体名 / 气泡宽度。 */
function GroupCard() {
  const settings = useSettings()
  const group = settings.group
  const patch = (next: Partial<GroupSettings>): void => {
    saveSettings({ group: { ...group, ...next } })
  }
  return h('div', { className: 'dsh-av-card' },
    h('div', { className: 'dsh-av-card-title' }, '群聊页'),
    h('div', { className: 'dsh-av-card-hint' }, '只影响右边那半页的排版，不改对话本身。'),
    h(Row, { label: '头像大小', hint: `${GROUP_AVATAR_MIN} – ${GROUP_AVATAR_MAX} px` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_AVATAR_MIN, max: GROUP_AVATAR_MAX, step: 1,
        value: group.avatarSize,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ avatarSize: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_AVATAR_MIN, max: GROUP_AVATAR_MAX, step: 1,
        value: group.avatarSize,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_AVATAR_MIN && n <= GROUP_AVATAR_MAX) patch({ avatarSize: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, group.avatarSize + ' px'),
    ),
    h(Row, { label: '字号', hint: `${GROUP_FONT_MIN} – ${GROUP_FONT_MAX} px` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_FONT_MIN, max: GROUP_FONT_MAX, step: 1,
        value: group.fontSize,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ fontSize: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_FONT_MIN, max: GROUP_FONT_MAX, step: 1,
        value: group.fontSize,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_FONT_MIN && n <= GROUP_FONT_MAX) patch({ fontSize: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, group.fontSize + ' px'),
    ),
    h(Row, { label: '字体', hint: '填系统里装了的字体名；留空 = 系统默认。选中文字后可以改' },
      h('input', {
        className: 'dsh-av-input',
        type: 'text',
        list: 'dsh-av-font-presets',
        placeholder: '例如 微软雅黑 / KaiTi / Consolas',
        value: group.font,
        maxLength: GROUP_FONT_NAME_MAX,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ font: sanitizeFontName(e.target.value) }),
      }),
      h('datalist', { id: 'dsh-av-font-presets' },
        GROUP_FONT_PRESETS.map((name) => h('option', { key: name, value: name })),
      ),
    ),
    h(Row, { label: '群聊宽度', hint: `${GROUP_RATIO_MIN} – ${GROUP_RATIO_MAX} %（= settings.json 的 group.panelRatio）` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_RATIO_MIN, max: GROUP_RATIO_MAX, step: 1,
        value: group.panelRatio,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ panelRatio: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_RATIO_MIN, max: GROUP_RATIO_MAX, step: 1,
        value: group.panelRatio,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_RATIO_MIN && n <= GROUP_RATIO_MAX) patch({ panelRatio: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, group.panelRatio + ' %'),
    ),
    h(Row, { label: '气泡宽度', hint: '气泡最宽占面板的比例（头像另占）' },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_WIDTH_MIN, max: GROUP_WIDTH_MAX, step: 1,
        value: group.messageWidth,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ messageWidth: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_WIDTH_MIN, max: GROUP_WIDTH_MAX, step: 1,
        value: group.messageWidth,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_WIDTH_MIN && n <= GROUP_WIDTH_MAX) patch({ messageWidth: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, group.messageWidth + ' %'),
    ),
    h('div', { className: 'dsh-av-names-head', style: { marginTop: '10px' } }, '时间线窗口（越大越能往前翻，越吃性能）'),
    h(Row, { label: '派活/汇报条数', hint: `${GROUP_EVENTS_MIN} – ${GROUP_EVENTS_MAX}` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_EVENTS_MIN, max: GROUP_EVENTS_MAX, step: 10,
        value: group.maxEvents,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ maxEvents: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_EVENTS_MIN, max: GROUP_EVENTS_MAX, step: 1,
        value: group.maxEvents,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_EVENTS_MIN && n <= GROUP_EVENTS_MAX) patch({ maxEvents: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, String(group.maxEvents)),
    ),
    h(Row, { label: '主 AI 条数', hint: `${GROUP_MAIN_MIN} – ${GROUP_MAIN_MAX}` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_MAIN_MIN, max: GROUP_MAIN_MAX, step: 10,
        value: group.mainText,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ mainText: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_MAIN_MIN, max: GROUP_MAIN_MAX, step: 1,
        value: group.mainText,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_MAIN_MIN && n <= GROUP_MAIN_MAX) patch({ mainText: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, String(group.mainText)),
    ),
    h(Row, { label: '每个子智能体条数', hint: `${GROUP_AGENT_MIN} – ${GROUP_AGENT_MAX}` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_AGENT_MIN, max: GROUP_AGENT_MAX, step: 5,
        value: group.agentText,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ agentText: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_AGENT_MIN, max: GROUP_AGENT_MAX, step: 1,
        value: group.agentText,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_AGENT_MIN && n <= GROUP_AGENT_MAX) patch({ agentText: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, String(group.agentText)),
    ),
    h(Row, { label: '我的条数', hint: `${GROUP_USER_MIN} – ${GROUP_USER_MAX}` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_USER_MIN, max: GROUP_USER_MAX, step: 5,
        value: group.userText,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ userText: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_USER_MIN, max: GROUP_USER_MAX, step: 1,
        value: group.userText,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_USER_MIN && n <= GROUP_USER_MAX) patch({ userText: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, String(group.userText)),
    ),
    h(Row, { label: '一次显示条数', hint: `${GROUP_PAGE_MIN} – ${GROUP_PAGE_MAX}（更早的往上翻再加载）` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_PAGE_MIN, max: GROUP_PAGE_MAX, step: 10,
        value: group.pageSize,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ pageSize: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_PAGE_MIN, max: GROUP_PAGE_MAX, step: 1,
        value: group.pageSize,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_PAGE_MIN && n <= GROUP_PAGE_MAX) patch({ pageSize: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, String(group.pageSize)),
    ),
    h(Row, { label: '单条字数上限', hint: `${GROUP_TEXT_MIN} – ${GROUP_TEXT_MAX_LIMIT}` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_TEXT_MIN, max: GROUP_TEXT_MAX_LIMIT, step: 100,
        value: group.textMax,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ textMax: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_TEXT_MIN, max: GROUP_TEXT_MAX_LIMIT, step: 1,
        value: group.textMax,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_TEXT_MIN && n <= GROUP_TEXT_MAX_LIMIT) patch({ textMax: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, group.textMax + ' 字'),
    ),
  )
}
/** 名字卡：我的名字 / 当前会话（主 AI）名字 / 子智能体名字。 */
function NamesCard() {
  useSettings()
  const sessionId = getCurrentSessionId()
  const names: NamesSettings = getSettings().names
  const [agents, setAgents] = useState<Array<{ childId: string; label: string }>>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (sessionId === '') { setAgents([]); return }
    setLoading(true)
    fetch(`${API}/agents?session=${encodeURIComponent(sessionId)}`)
      .then((response) => response.json())
      .then((payload) => {
        if (cancelled) return
        const list = Array.isArray(payload?.children) ? payload.children : []
        setAgents(list.filter((item: any) => typeof item?.childId === 'string'))
      })
      .catch(() => { if (!cancelled) setAgents([]) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [sessionId])

  const save = (patch: Partial<NamesSettings>): void => { saveSettings({ names: patch }) }

  return h('div', { className: 'dsh-av-card' },
    h('div', { className: 'dsh-av-card-title' }, '名字'),
    h('div', { className: 'dsh-av-card-hint' }, '「我的名字」「主 AI 名字」在上面两张头像卡里；这里配每个对话和每个子智能体的覆盖名。'),

    sessionId === ''
      ? h(Row, { label: '当前会话', hint: '先打开一个对话' })
      : h(Row, { label: '这个对话的主 AI', hint: '留空 = 主 AI' },
          h('input', {
            className: 'dsh-av-input', type: 'text', placeholder: '主 AI', maxLength: 40,
            value: names.sessions[sessionId] ?? '',
            onChange: (e: ChangeEvent<HTMLInputElement>) => save({ sessions: { [sessionId]: e.target.value } }),
          }),
        ),
    sessionId === ''
      ? null
      : h('div', { className: 'dsh-av-names' },
          h('div', { className: 'dsh-av-names-head' }, loading ? '读取子智能体…' : `子智能体（${agents.length}）`),
          agents.length === 0
            ? h('div', { className: 'dsh-av-hint' }, '这个对话里还没有子智能体。')
            : agents.map((agent) => h('div', { key: agent.childId, className: 'dsh-av-names-row' },
                h('code', { className: 'dsh-av-sid', title: agent.childId }, agent.label || agent.childId.slice(0, 10)),
                h('input', {
                  className: 'dsh-av-input', type: 'text', placeholder: agent.label, maxLength: 40,
                  value: names.agents[agent.childId] ?? '',
                  onChange: (e: ChangeEvent<HTMLInputElement>) => save({ agents: { [agent.childId]: e.target.value } }),
                }),
              )),
        ),
  )
}
/** #rrggbb ← rgb(r,g,b)。 */
function rgbToHex(rgb: string): string {
  const match = /rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(rgb)
  if (match === null) return ''
  return '#' + [match[1], match[2], match[3]].map((part) => Number(part).toString(16).padStart(2, '0')).join('')
}

/** 读当前主题里某个颜色变量的实际值（取色器默认值就是"当前主题下的颜色"）。 */
function themeColor(expr: string, fallback: string): string {
  try {
    const probe = document.createElement('span')
    probe.style.cssText = `display:none;color:var(${expr},${fallback})`
    document.body.appendChild(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return rgbToHex(value) || fallback
  } catch {
    return fallback
  }
}

interface ColorFieldProps {
  label: string
  value: string
  fallback: string
  onChange: (value: string) => void
}

function ColorField({ label, value, fallback, onChange }: ColorFieldProps) {
  return h(Row, { label, hint: value === '' ? '跟随主题' : '自定义' },
    h('input', {
      className: 'dsh-av-color', type: 'color',
      value: value === '' ? fallback : value,
      onChange: (e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value),
    }),
    h('span', { className: 'dsh-av-btn dsh-av-btn-quiet', onClick: () => onChange('') }, '跟随主题'),
  )
}

/** 群聊配色：全局名字字体/颜色、气泡背景，以及每个成员单独的颜色。 */
function StyleCard() {
  useSettings()
  const sessionId = getCurrentSessionId()
  const group = getSettings().group
  const [agents, setAgents] = useState<Array<{ childId: string; label: string }>>([])

  useEffect(() => {
    let cancelled = false
    if (sessionId === '') { setAgents([]); return }
    fetch(`${API}/agents?session=${encodeURIComponent(sessionId)}`)
      .then((response) => response.json())
      .then((payload) => {
        if (cancelled) return
        const list = Array.isArray(payload?.children) ? payload.children : []
        setAgents(list.filter((item: any) => typeof item?.childId === 'string'))
      })
      .catch(() => { if (!cancelled) setAgents([]) })
    return () => { cancelled = true }
  }, [sessionId])

  const patch = (next: Partial<GroupSettings>): void => { saveSettings({ group: { ...group, ...next } }) }
  const setMember = (key: string, next: { nameColor?: string; bubbleColor?: string }): void => {
    const merged = { ...(group.members[key] ?? {}), ...next }
    const clean: { nameColor?: string; bubbleColor?: string } = {}
    if (merged.nameColor !== undefined && merged.nameColor !== '') clean.nameColor = merged.nameColor
    if (merged.bubbleColor !== undefined && merged.bubbleColor !== '') clean.bubbleColor = merged.bubbleColor
    const members = { ...group.members }
    if (clean.nameColor === undefined && clean.bubbleColor === undefined) delete members[key]
    else members[key] = clean
    saveSettings({ group: { ...group, members } })
  }

  /** 一套色板的编辑器：主 AI / 我 / 子智能体轮换色。 */
  const paletteBlock = (label: string, key: 'dark' | 'light') => {
    const current = group.palettes[key]
    const set = (next: GroupPalette): void => {
      saveSettings({ group: { ...group, palettes: { ...group.palettes, [key]: next } } })
    }
    return h('div', { className: 'dsh-av-palette-block' },
      h('div', { className: 'dsh-av-names-head' }, label),
      h(ColorField, {
        label: '主 AI 气泡', value: current.main, fallback: '#3a4f6b',
        onChange: (value: string) => set({ ...current, main: value === '' ? '#3a4f6b' : value }),
      }),
      h(ColorField, {
        label: '我的气泡', value: current.user, fallback: '#31513d',
        onChange: (value: string) => set({ ...current, user: value === '' ? '#31513d' : value }),
      }),
      h('div', { className: 'dsh-av-member-row' },
        h('code', { className: 'dsh-av-sid' }, `子智能体色板（${current.agents.length}）`),
        h('div', { className: 'dsh-av-group' },
          current.agents.map((color, index) => h('input', {
            key: `${key}-${index}`,
            className: 'dsh-av-color', type: 'color', title: `子智能体 ${index + 1}`,
            value: color,
            onChange: (e: ChangeEvent<HTMLInputElement>) => {
              const agents = [...current.agents]
              agents[index] = e.target.value
              set({ ...current, agents })
            },
          })),
          h('span', {
            className: 'dsh-av-btn dsh-av-btn-quiet',
            onClick: () => set({
              main: key === 'dark' ? DEFAULT_GROUP_PALETTE.main : DEFAULT_GROUP_PALETTE_LIGHT.main,
              user: key === 'dark' ? DEFAULT_GROUP_PALETTE.user : DEFAULT_GROUP_PALETTE_LIGHT.user,
              agents: [...(key === 'dark' ? DEFAULT_GROUP_PALETTE.agents : DEFAULT_GROUP_PALETTE_LIGHT.agents)],
            }),
          }, '重置这套'),
        ),
      ),
    )
  }
  const nameFallback = themeColor('--dsw-alias-label-secondary', '#999999')
  const bubbleFallback = themeColor('--dsw-alias-bg-layer-1', '#1e1e1e')
  const members = [
    { key: 'main', label: '主 AI' },
    { key: 'user', label: '我' },
    ...agents.map((agent) => ({ key: agent.childId, label: agent.label || agent.childId.slice(0, 10) })),
  ]

  return h('div', { className: 'dsh-av-card' },
    h('div', { className: 'dsh-av-card-title' }, '群聊配色'),
    h('div', { className: 'dsh-av-card-hint' }, '留空（跟随主题）就用当前主题色；选过的颜色按你选的值显示。'),
    h(Row, { label: '名字字体', hint: '系统字体名，留空 = 跟随主题' },
      h('input', {
        className: 'dsh-av-input', type: 'text', list: 'dsh-av-font-presets', placeholder: '继承主题',
        value: group.nameFont, maxLength: 60,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ nameFont: sanitizeFontName(e.target.value) }),
      }),
    ),
    h(Row, { label: '名字字号', hint: `${GROUP_NAME_MIN} – ${GROUP_NAME_MAX} px` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: GROUP_NAME_MIN, max: GROUP_NAME_MAX, step: 1,
        value: group.nameSize,
        onChange: (e: ChangeEvent<HTMLInputElement>) => patch({ nameSize: Number(e.target.value) }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: GROUP_NAME_MIN, max: GROUP_NAME_MAX, step: 1,
        value: group.nameSize,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= GROUP_NAME_MIN && n <= GROUP_NAME_MAX) patch({ nameSize: n }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, group.nameSize + ' px'),
    ),
    h(ColorField, {
      label: '名字颜色', value: group.nameColor, fallback: nameFallback,
      onChange: (value: string) => patch({ nameColor: value }),
    }),
    h(ColorField, {
      label: '气泡背景', value: group.bubbleColor, fallback: bubbleFallback,
      onChange: (value: string) => patch({ bubbleColor: value }),
    }),
    paletteBlock('暗色主题色板（深色界面用）', 'dark'),
    paletteBlock('亮色主题色板（浅色界面用）', 'light'),
    h('div', { className: 'dsh-av-names-head', style: { marginTop: '10px' } }, '每个成员（名字颜色 / 气泡颜色）'),
    members.length === 0
      ? h('div', { className: 'dsh-av-hint' }, '先打开一个对话。')
      : members.map((member) => h('div', { key: member.key, className: 'dsh-av-member-row' },
          h('code', { className: 'dsh-av-sid', title: member.key }, member.label),
          h('div', { className: 'dsh-av-group' },
            h('input', {
              className: 'dsh-av-color', type: 'color', title: '名字颜色',
              value: group.members[member.key]?.nameColor || nameFallback,
              onChange: (e: ChangeEvent<HTMLInputElement>) => setMember(member.key, { nameColor: e.target.value }),
            }),
            h('input', {
              className: 'dsh-av-color', type: 'color', title: '气泡颜色',
              value: group.members[member.key]?.bubbleColor || bubbleFallback,
              onChange: (e: ChangeEvent<HTMLInputElement>) => setMember(member.key, { bubbleColor: e.target.value }),
            }),
            h('span', { className: 'dsh-av-btn dsh-av-btn-quiet', onClick: () => setMember(member.key, { nameColor: '', bubbleColor: '' }) }, '跟随主题'),
          ),
        )),
  )
}
/** 悬停大图：头像停 3 秒弹出的那张卡片。 */
function HoverCard() {
  const settings = useSettings()
  const size = settings.hover.size
  return h('div', { className: 'dsh-av-card' },
    h('div', { className: 'dsh-av-card-title' }, '悬停大图'),
    h('div', { className: 'dsh-av-card-hint' }, '鼠标在任意头像上停 3 秒，弹出这张大图 + 名字（聊天区和群聊页都生效）。'),
    h(Row, { label: '大图尺寸', hint: `${HOVER_MIN} – ${HOVER_MAX} px` },
      h('input', {
        className: 'dsh-av-range', type: 'range', min: HOVER_MIN, max: HOVER_MAX, step: 8,
        value: size,
        onChange: (e: ChangeEvent<HTMLInputElement>) => saveSettings({ hover: { size: Number(e.target.value) } }),
      }),
      h('input', {
        className: 'dsh-av-num', type: 'number', min: HOVER_MIN, max: HOVER_MAX, step: 1,
        value: size,
        onChange: (e: ChangeEvent<HTMLInputElement>) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= HOVER_MIN && n <= HOVER_MAX) saveSettings({ hover: { size: n } }) },
      }),
      h('span', { className: 'dsh-av-size-val' }, size + ' px'),
    ),
  )
}
export function AvatarPanel(): any {
  const settings = useSettings()
  const [status, setStatus] = useState('')
  const [crop, setCrop] = useState<CropTarget | null>(null)

  useEffect(() => { loadSettings() }, [])

  /** 全局选择图片：这里直接用一个临时 input，避免卡片里再复制一套。 */
  const pickGlobal = (kind: AvatarKind): void => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/webp,image/gif'
    input.onchange = () => {
      const file = input.files && input.files[0]
      if (!file) return
      const reader = new FileReader()
      reader.onload = () => setCrop({ kind, title: `${KIND_LABEL[kind]}（全局）`, src: String(reader.result) })
      reader.readAsDataURL(file)
    }
    input.click()
  }

  const onCropDone = (dataUrl: string): void => {
    const target = crop
    setCrop(null)
    if (target === null) return
    uploadAvatar(target.kind, dataUrl, target.sessionId)
      .then((d) => {
        if (d && d.ok) { setStatus('已保存'); notify() } else setStatus('上传失败：' + ((d && d.error) || '未知错误'))
      })
      .catch((err) => setStatus('上传失败：' + String(err)))
  }

  return h('div', { className: 'dsh-av-panel' },
    h(AvatarCard, {
      kind: 'ai',
      title: 'AI 头像',
      hint: '显示在每轮最终 AI 回复的左侧',
      config: settings.ai,
      onPick: pickGlobal,
      onStatus: setStatus,
      nameValue: settings.names.ai,
      namePlaceholder: '主 AI',
      nameHint: '群聊页里主 AI 的默认名字',
      onNameChange: (value: string) => saveSettings({ names: { ai: value } }),
    }),
    h(AvatarCard, {
      kind: 'user',
      title: '用户头像',
      hint: '显示在你的每条输入右侧',
      config: settings.user,
      onPick: pickGlobal,
      onStatus: setStatus,
      nameValue: settings.names.user,
      namePlaceholder: '我',
      nameHint: '群聊页里你自己的默认名字',
      onNameChange: (value: string) => saveSettings({ names: { user: value } }),
    }),
    h(SessionCard, { onPick: setCrop, onStatus: setStatus }),
    h(SessionList, { onStatus: setStatus }),
    h(GroupCard, null),
    h(NamesCard, null),
    h(StyleCard, null),
    h(HoverCard, null),
    h('div', { className: 'dsh-av-card' },
      h(Row, { label: '启用插件', hint: '关闭后移除全部头像（设置保留）' },
        h(Toggle, {
          checked: settings.plugin.enabled !== false,
          onChange: (v) => saveSettings({ plugin: { enabled: v } }),
        }),
      ),
      h(Row, { label: '排查信息', hint: '把当前会话 id 与装饰行数写进 Host 的 diag.log' },
        h('span', {
          className: 'dsh-av-btn dsh-av-btn-quiet',
          onClick: () => {
            reportDiag({ sessionId: getCurrentSessionId(), stats: decorateStats(), sessions: getSessionSummaries().length })
            setStatus('已写入 diag.log')
          },
        }, '写入诊断'),
      ),
    ),
    h('div', { className: 'dsh-av-status' }, status),
    crop === null ? null : h(CropDialog, {
      src: crop.src,
      shape: settings[crop.kind].shape,
      title: crop.title,
      onCancel: () => setCrop(null),
      onDone: onCropDone,
    }),
  )
}
