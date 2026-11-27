import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AVATAR_MAX,
  AVATAR_MIN,
  DEFAULT_AVATAR_SIZE,
  agentColorIndex,
  DEFAULT_GROUP_PALETTE,
  DEFAULT_GROUP_PALETTE_LIGHT,
  DEFAULT_SETTINGS,
  GROUP_FONT_FALLBACK,
  GROUP_FONT_NAME_MAX,
  NAME_MAX,
  sanitizeColor,
  clampSize,
  effectiveAvatarPath,
  groupFontFamily,
  hasSessionOverride,
  isAvatarShape,
  readRemoveSessions,
  sanitizeFontName,
  sanitizeSettings,
  type Settings,
} from '../src/pure/settings.js'

test('默认值：两侧头像 + 插件开关', () => {
  assert.equal(DEFAULT_SETTINGS.plugin.enabled, true)
  assert.equal(DEFAULT_SETTINGS.ai.showAvatar, true)
  assert.equal(DEFAULT_SETTINGS.user.showAvatar, true)
  assert.equal(DEFAULT_SETTINGS.ai.avatarSize, DEFAULT_AVATAR_SIZE)
  assert.equal(DEFAULT_SETTINGS.user.avatarSize, DEFAULT_AVATAR_SIZE)
  assert.equal(DEFAULT_SETTINGS.user.avatarSize, DEFAULT_AVATAR_SIZE)
  assert.equal(DEFAULT_SETTINGS.ai.shape, 'circle')
  assert.equal(DEFAULT_SETTINGS.user.shape, 'circle')
})

test('isAvatarShape：只认 circle / square', () => {
  assert.equal(isAvatarShape('circle'), true)
  assert.equal(isAvatarShape('square'), true)
  assert.equal(isAvatarShape('rounded'), false)
  assert.equal(isAvatarShape(undefined), false)
})

test('clampSize：区间与非法值', () => {
  assert.equal(clampSize(AVATAR_MIN - 100), AVATAR_MIN)
  assert.equal(clampSize(AVATAR_MAX + 100), AVATAR_MAX)
  assert.equal(clampSize(40.4), 40)
  assert.equal(clampSize('abc'), DEFAULT_AVATAR_SIZE)
  assert.equal(clampSize(Number.NaN), DEFAULT_AVATAR_SIZE)
})

test('sanitizeSettings：非法类型回落、未知字段丢弃', () => {
  const base: Settings = DEFAULT_SETTINGS
  const next = sanitizeSettings({
    plugin: { enabled: 'yes' },
    ai: { showAvatar: 'x', avatarPath: 123, avatarSize: 999, shape: 'triangle' },
    user: { avatarSize: 2, showAvatar: false, shape: 'square' },
    // 历史遗留字段（含已删除的轮次标签开关）：应被丢弃
    roundLabel: true,
    ui: { foldGlobal: 'folded' },
    export: { showButton: true },
    historyCount: 20,
  }, base)

  assert.equal(next.plugin.enabled, base.plugin.enabled)
  assert.equal(next.ai.showAvatar, base.ai.showAvatar)
  assert.equal(next.ai.avatarPath, base.ai.avatarPath)
  assert.equal(next.ai.avatarSize, AVATAR_MAX)
  assert.equal(next.user.showAvatar, false)
  assert.equal(next.user.avatarSize, AVATAR_MIN)
  assert.equal(next.ai.shape, 'circle') // 非法形状回落 current
  assert.equal(next.user.shape, 'square')
  assert.deepEqual(Object.keys(next).sort(), ['ai', 'group', 'hover', 'names', 'plugin', 'sessions', 'user'])
  assert.deepEqual(Object.keys(next.ai).sort(), ['avatarPath', 'avatarSize', 'shape', 'showAvatar'])
})

test('sanitizeSettings：合法 patch 生效', () => {
  const next = sanitizeSettings({
    plugin: { enabled: false },
    ai: { showAvatar: false, avatarPath: '/tmp/x.png', avatarSize: 48, shape: 'square' },
  }, DEFAULT_SETTINGS)
  assert.equal(next.plugin.enabled, false)
  assert.equal(next.ai.showAvatar, false)
  assert.equal(next.ai.avatarPath, '/tmp/x.png')
  assert.equal(next.ai.avatarSize, 48)
  assert.equal(next.ai.shape, 'square')
})

test('浅合并：patch 覆盖、缺省保留 base', () => {
  const merged = sanitizeSettings({
    plugin: { enabled: false },
    user: { avatarSize: 200 },
  }, DEFAULT_SETTINGS)
  assert.equal(merged.plugin.enabled, false)
  assert.equal(merged.user.avatarSize, AVATAR_MAX)
  assert.equal(merged.user.showAvatar, DEFAULT_SETTINGS.user.showAvatar)
  assert.equal(merged.ai.avatarSize, DEFAULT_SETTINGS.ai.avatarSize)
  assert.equal(merged.ai.shape, DEFAULT_SETTINGS.ai.shape)
  assert.equal(merged.user.shape, 'circle')
})

test('空输入是恒等变换（且对同一输入幂等）', () => {
  assert.deepEqual(sanitizeSettings(undefined, DEFAULT_SETTINGS), DEFAULT_SETTINGS)
  assert.deepEqual(sanitizeSettings(null, DEFAULT_SETTINGS), DEFAULT_SETTINGS)
  const once = sanitizeSettings({ ai: { avatarSize: 999 } }, DEFAULT_SETTINGS)
  assert.deepEqual(sanitizeSettings(once, DEFAULT_SETTINGS), once)
})

test('sanitizeSettings：会话覆盖按会话合并，非法 id 丢弃', () => {
  const base = sanitizeSettings({}, DEFAULT_SETTINGS)
  const first = sanitizeSettings({
    sessions: {
      'session-aaa': { ai: '/tmp/a.png' },
      'bad id': { ai: '/tmp/x.png' },
      '../evil': { ai: '/tmp/y.png' },
    },
  }, base)
  assert.deepEqual(Object.keys(first.sessions), ['session-aaa'])
  assert.deepEqual(first.sessions['session-aaa'], { ai: '/tmp/a.png' })

  // 只改 user：ai 必须保留
  const second = sanitizeSettings({ sessions: { 'session-aaa': { user: '/tmp/u.png' } } }, first)
  assert.deepEqual(second.sessions['session-aaa'], { ai: '/tmp/a.png', user: '/tmp/u.png' })

  // 置 null：只清掉这一种类，整条还在
  const third = sanitizeSettings({ sessions: { 'session-aaa': { ai: null } } }, second)
  assert.deepEqual(third.sessions['session-aaa'], { user: '/tmp/u.png' })

  // 两种都清 → 整条删掉
  const fourth = sanitizeSettings({ sessions: { 'session-aaa': { user: null } } }, third)
  assert.deepEqual(fourth.sessions, {})
})

test('readRemoveSessions：读显式删除列表并去重', () => {
  assert.deepEqual(readRemoveSessions({ removeSessions: ['a', 'a', 'bad id', 'b'] }), ['a', 'b'])
  assert.deepEqual(readRemoveSessions({}), [])
  assert.deepEqual(readRemoveSessions(undefined), [])
})

test('effectiveAvatarPath / hasSessionOverride：会话优先，回退全局', () => {
  const settings = sanitizeSettings({
    ai: { avatarPath: '/tmp/global-ai.png' },
    sessions: { 'session-aaa': { ai: '/tmp/session-ai.png' } },
  }, DEFAULT_SETTINGS)
  assert.equal(effectiveAvatarPath(settings, 'ai', 'session-aaa'), '/tmp/session-ai.png')
  assert.equal(effectiveAvatarPath(settings, 'ai', 'session-other'), '/tmp/global-ai.png')
  assert.equal(effectiveAvatarPath(settings, 'ai', null), '/tmp/global-ai.png')
  assert.equal(effectiveAvatarPath(settings, 'user', 'session-aaa'), '')
  assert.equal(hasSessionOverride(settings, 'session-aaa', 'ai'), true)
  assert.equal(hasSessionOverride(settings, 'session-aaa', 'user'), false)
  assert.equal(hasSessionOverride(settings, 'nope', 'ai'), false)
})
test('默认值：群聊页外观', () => {
  assert.equal(DEFAULT_SETTINGS.group.avatarSize, 24)
  assert.equal(DEFAULT_SETTINGS.group.fontSize, 12)
  assert.equal(DEFAULT_SETTINGS.group.font, '')
  assert.equal(DEFAULT_SETTINGS.group.messageWidth, 92)
})

test('sanitizeSettings：群聊页外观逐字段钳制（头像最大 128）', () => {
  const next = sanitizeSettings({
    group: { avatarSize: 999, fontSize: 2, font: 'comic-sans', messageWidth: 200 },
  }, DEFAULT_SETTINGS)
  assert.equal(next.group.avatarSize, 128)
  assert.equal(next.group.fontSize, 10)
  assert.equal(next.group.font, 'comic-sans')
  assert.equal(next.group.messageWidth, 100)

  const kept = sanitizeSettings({ group: { avatarSize: 40 } }, next)
  assert.equal(kept.group.avatarSize, 40)
  assert.equal(kept.group.fontSize, 10) // 未提到的字段沿用 current
})

test('字体名：旧枚举映射、去危险字符、截断、生成 font-family', () => {
  assert.equal(sanitizeFontName('kai'), 'KaiTi')
  assert.equal(sanitizeFontName('mono'), 'Consolas')
  assert.equal(sanitizeFontName('system'), '')
  assert.equal(sanitizeFontName('  Microsoft   YaHei  '), 'Microsoft YaHei')
  assert.equal(sanitizeFontName('a"; } body { color: red'), 'a body color: red')
  assert.equal(sanitizeFontName('x'.repeat(100)).length, GROUP_FONT_NAME_MAX)
  assert.equal(groupFontFamily(''), GROUP_FONT_FALLBACK)
  assert.match(groupFontFamily('KaiTi'), /^"KaiTi", system-ui/)
  assert.match(groupFontFamily('KaiTi'), /Microsoft YaHei/)
})
test('名字表：主 AI / 用户默认名 + 会话与子智能体覆盖，净化与删除', () => {
  const base = sanitizeSettings({}, DEFAULT_SETTINGS)
  const next = sanitizeSettings({
    names: {
      ai: '  主控 AI  ',
      user: '  齐悦  ',
      sessions: { 'session-aaa': '齐悦魔兽', 'bad id': 'x' },
      agents: { 'child-1': '青岚' },
    },
  }, base)
  assert.equal(next.names.ai, '主控 AI')
  assert.equal(next.names.user, '齐悦')
  assert.deepEqual(next.names.sessions, { 'session-aaa': '齐悦魔兽' })
  assert.deepEqual(next.names.agents, { 'child-1': '青岚' })

  // 空串 = 删掉该键；未提到的键保留
  const cleared = sanitizeSettings({ names: { sessions: { 'session-aaa': '' } } }, next)
  assert.deepEqual(cleared.names.sessions, {})
  assert.equal(cleared.names.user, '齐悦')
  assert.deepEqual(cleared.names.agents, { 'child-1': '青岚' })

  // 换行/控制字符被压掉，长度受限
  const messy = sanitizeSettings({ names: { user: 'a\nb\tc' } }, cleared)
  assert.equal(messy.names.user, 'a b c')
  const long = sanitizeSettings({ names: { user: 'x'.repeat(80) } }, messy)
  assert.equal(long.names.user.length, NAME_MAX)
})

test('名字表：旧版 self 字段迁移成 user', () => {
  const next = sanitizeSettings({ names: { self: '老名字' } }, DEFAULT_SETTINGS)
  assert.equal(next.names.user, '老名字')
  assert.equal(next.names.ai, '')
})
test('群聊窗口设置：默认值与钳制', () => {
  assert.equal(DEFAULT_SETTINGS.group.maxEvents, 120)
  assert.equal(DEFAULT_SETTINGS.group.mainText, 80)
  assert.equal(DEFAULT_SETTINGS.group.agentText, 24)
  assert.equal(DEFAULT_SETTINGS.group.userText, 30)
  assert.equal(DEFAULT_SETTINGS.group.textMax, 1600)
  const big = sanitizeSettings({ group: { maxEvents: 99999, mainText: 1, agentText: 99999, userText: 99999, textMax: 1 } }, DEFAULT_SETTINGS)
  assert.equal(big.group.maxEvents, 800)
  assert.equal(big.group.mainText, 10)
  assert.equal(big.group.agentText, 300)
  assert.equal(big.group.userText, 300)
  assert.equal(big.group.textMax, 200)
})
test('群聊面板宽度比例：默认 45，钳到 20–70', () => {
  assert.equal(DEFAULT_SETTINGS.group.panelRatio, 45)
  assert.equal(sanitizeSettings({ group: { panelRatio: 5 } }, DEFAULT_SETTINGS).group.panelRatio, 20)
  assert.equal(sanitizeSettings({ group: { panelRatio: 900 } }, DEFAULT_SETTINGS).group.panelRatio, 70)
  assert.equal(sanitizeSettings({ group: { panelRatio: 58 } }, DEFAULT_SETTINGS).group.panelRatio, 58)
})
test('群聊配色：颜色只认 #rgb/#rrggbb，成员配色可设可删', () => {
  const next = sanitizeSettings({
    group: {
      nameFont: 'KaiTi', nameColor: '#FF5500', bubbleColor: 'red',
      members: { main: { nameColor: '#0f0', bubbleColor: 'nope' }, 'child-1': { bubbleColor: '#123456' }, 'bad id': { nameColor: '#fff' } },
    },
  }, DEFAULT_SETTINGS)
  assert.equal(next.group.nameFont, 'KaiTi')
  assert.equal(next.group.nameColor, '#ff5500')
  assert.equal(next.group.bubbleColor, '')       // 非法颜色 → 跟随主题
  assert.deepEqual(next.group.members.main, { nameColor: '#0f0' })
  assert.deepEqual(next.group.members['child-1'], { bubbleColor: '#123456' })
  assert.equal(next.group.members['bad id'], undefined)

  // 全清掉后该成员条目消失
  const cleared = sanitizeSettings({ group: { members: { main: { nameColor: '', bubbleColor: '' } } } }, next)
  assert.equal(cleared.group.members.main, undefined)
  assert.deepEqual(cleared.group.members['child-1'], { bubbleColor: '#123456' })
  assert.equal(sanitizeColor('#abc'), '#abc')
  assert.equal(sanitizeColor('rgb(1,2,3)'), '')
})
test('默认气泡色板：写进设置、子智能体多色、非法值回退', () => {
  const base = sanitizeSettings({}, DEFAULT_SETTINGS)
  assert.equal(base.group.palette.main, DEFAULT_GROUP_PALETTE.main)
  assert.equal(base.group.palette.user, DEFAULT_GROUP_PALETTE.user)
  assert.equal(base.group.palette.agents.length, DEFAULT_GROUP_PALETTE.agents.length)
  assert.ok(base.group.palette.agents.length >= 6)

  const custom = sanitizeSettings({ group: { palette: { main: '#111111', user: 'bad', agents: ['#222222', '#333'] } } }, base)
  assert.equal(custom.group.palette.main, '#111111')
  assert.equal(custom.group.palette.user, '')            // 非法 → 空（跟随主题）
  assert.deepEqual(custom.group.palette.agents, ['#222222', '#333'])

  // 全非法或空数组 → 退回默认色板
  const reset = sanitizeSettings({ group: { palette: { agents: ['nope'] } } }, custom)
  assert.deepEqual(reset.group.palette.agents, custom.group.palette.agents)
})
test('名字字号：默认 12，钳到 8–28', () => {
  assert.equal(DEFAULT_SETTINGS.group.nameSize, 12)
  assert.equal(sanitizeSettings({ group: { nameSize: 2 } }, DEFAULT_SETTINGS).group.nameSize, 8)
  assert.equal(sanitizeSettings({ group: { nameSize: 99 } }, DEFAULT_SETTINGS).group.nameSize, 28)
  assert.equal(sanitizeSettings({ group: { nameSize: 16 } }, DEFAULT_SETTINGS).group.nameSize, 16)
})
test('群聊分页：默认每次 60 条，钳到 20–300', () => {
  assert.equal(DEFAULT_SETTINGS.group.pageSize, 60)
  assert.equal(sanitizeSettings({ group: { pageSize: 1 } }, DEFAULT_SETTINGS).group.pageSize, 20)
  assert.equal(sanitizeSettings({ group: { pageSize: 9999 } }, DEFAULT_SETTINGS).group.pageSize, 300)
  assert.equal(sanitizeSettings({ group: { pageSize: 120 } }, DEFAULT_SETTINGS).group.pageSize, 120)
})
test('亮/暗两套色板：默认值、按主题取值、可只改一套', () => {
  const base = sanitizeSettings({}, DEFAULT_SETTINGS)
  assert.equal(base.group.palettes.dark.main, DEFAULT_GROUP_PALETTE.main)
  assert.equal(base.group.palettes.light.main, DEFAULT_GROUP_PALETTE_LIGHT.main)
  assert.equal(base.group.palettes.light.agents.length, DEFAULT_GROUP_PALETTE_LIGHT.agents.length)
  // 暗色比原版浅（原来的 #243447 太深）
  assert.notEqual(base.group.palettes.dark.main, '#243447')

  const custom = sanitizeSettings({ group: { palettes: { light: { main: '#ffffff', user: 'bad', agents: ['#eeeeee'] } } } }, base)
  assert.equal(custom.group.palettes.light.main, '#ffffff')
  assert.equal(custom.group.palettes.light.user, '')
  assert.deepEqual(custom.group.palettes.light.agents, ['#eeeeee'])
  // 没动的那套保持原样
  assert.equal(custom.group.palettes.dark.main, base.group.palettes.dark.main)
})
test('悬停大图尺寸：默认 192，钳到 96–320', () => {
  assert.equal(DEFAULT_SETTINGS.hover.size, 192)
  assert.equal(sanitizeSettings({ hover: { size: 10 } }, DEFAULT_SETTINGS).hover.size, 96)
  assert.equal(sanitizeSettings({ hover: { size: 9999 } }, DEFAULT_SETTINGS).hover.size, 512)
  assert.equal(sanitizeSettings({ hover: { size: 240 } }, DEFAULT_SETTINGS).hover.size, 240)
  assert.equal(sanitizeSettings({}, DEFAULT_SETTINGS).hover.size, 192)
})
test('色板下标：同一 childId 永远同色，且落在范围内', () => {
  const first = agentColorIndex('child-abc', 10)
  assert.equal(agentColorIndex('child-abc', 10), first)
  assert.ok(first >= 0 && first < 10)
  assert.equal(agentColorIndex('x', 0), 0)
  const spread = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((n) => agentColorIndex('child-' + n, 10)))
  assert.ok(spread.size >= 3)
})