/**
 * 多语言：把界面上看得见的字符串走 DSH 的 locale 服务。
 *
 * 注册一个命名空间 `dshAvatarPlus`，包含中文 / 英文两份字典；
 * 拿不到 locale 服务时（老版本 / 离线）自动回落到中文原文，界面不会变成 key。
 */
type Dict = Record<string, string>

export const NS = 'dshAvatarPlus'

const zh: Dict = {
  'section.title': '头像',
  'card.ai': 'AI 头像',
  'card.user': '用户头像',
  'label.show': '显示头像',
  'label.name': '名字',
  'label.upload': '上传图片',
  'label.size': '头像大小',
  'label.shape': '头像框形状',
  'shape.circle': '圆形',
  'shape.square': '方形',
  'label.session': '当前会话',
  'label.configured': '已配置的会话',
  'label.myName': '我的名字',
  'label.defaultAi': '这个对话的主 AI',
  'label.plugin': '插件',
  'label.enabled': '启用插件',
  'label.gridTitle': '群聊页',
  'label.gridHint': '在右侧边栏的 TAB 里打开（不占对话宽度）',
  'btn.openGroup': '打开群聊',
  'btn.pick': '选择图片',
  'btn.delete': '删除',
  'btn.follow': '跟随主题',
  'btn.resetPalette': '重置这套',
  'btn.refresh': '刷新',
  'btn.latest': '↓ 最新',
  'btn.writeDiag': '写入诊断',
  'btn.crop': '确定',
  'btn.cancel': '取消',
  'label.avatarSize': '头像大小',
  'label.fontSize': '字号',
  'label.nameSize': '名字字号',
  'label.nameFont': '名字字体',
  'label.nameColor': '名字颜色',
  'label.bubbleColor': '气泡背景',
  'label.bubbleWidth': '气泡宽度',
  'label.window': '时间线窗口',
  'label.events': '派活/汇报条数',
  'label.mainText': '主 AI 条数',
  'label.agentText': '每个子智能体条数',
  'label.userText': '我的条数',
  'label.pageSize': '一次显示条数',
  'label.textMax': '单条字数上限',
  'label.paletteDark': '暗色主题色板（深色界面用）',
  'label.paletteLight': '亮色主题色板（浅色界面用）',
  'label.bubbleMain': '主 AI 气泡',
  'label.bubbleUser': '我的气泡',
  'label.members': '每个成员（名字颜色 / 气泡颜色）',
  'label.memberName': '主 AI',
  'label.memberSelf': '我',
  'label.hoverTitle': '悬停大图',
  'label.hoverSize': '大图尺寸',
  'label.stylesTitle': '群聊配色',
  'label.namesTitle': '名字',
  'tab.group': '群聊',
  'tab.groupHint': '主 AI 与子智能体的往来',
  'msg.loading': '加载中…',
  'msg.empty': '这个对话里还没有子智能体活动。',
  'msg.noSession': '先打开一个对话。',
  'msg.unbound': '未绑定会话',
  'msg.loadFailed': '读取失败',
  'msg.noSubagents': '还没有子智能体',
  'msg.followTheme': '跟随主题',
  'msg.custom': '自定义',
  'name.ai': '主 AI',
  'name.self': '我',
  'kind.task': '派活',
  'kind.report': '汇报',
}

const en: Dict = {
  'section.title': 'Avatars',
  'card.ai': 'AI avatar',
  'card.user': 'Your avatar',
  'label.show': 'Show avatar',
  'label.name': 'Name',
  'label.upload': 'Upload image',
  'label.size': 'Avatar size',
  'label.shape': 'Frame shape',
  'shape.circle': 'Circle',
  'shape.square': 'Square',
  'label.session': 'This session',
  'label.configured': 'Configured sessions',
  'label.myName': 'My name',
  'label.defaultAi': 'Main AI of this chat',
  'label.plugin': 'Plugin',
  'label.enabled': 'Enable plugin',
  'label.gridTitle': 'Group chat',
  'label.gridHint': 'Opens as a tab in the right sidebar (takes no chat width)',
  'btn.openGroup': 'Open group chat',
  'btn.pick': 'Choose image',
  'btn.delete': 'Remove',
  'btn.follow': 'Follow theme',
  'btn.resetPalette': 'Reset palette',
  'btn.refresh': 'Refresh',
  'btn.latest': '↓ Latest',
  'btn.writeDiag': 'Write diagnostics',
  'btn.crop': 'Apply',
  'btn.cancel': 'Cancel',
  'label.avatarSize': 'Avatar size',
  'label.fontSize': 'Font size',
  'label.nameSize': 'Name size',
  'label.nameFont': 'Name font',
  'label.nameColor': 'Name color',
  'label.bubbleColor': 'Bubble background',
  'label.bubbleWidth': 'Bubble width',
  'label.window': 'Timeline window',
  'label.events': 'Tasks/reports',
  'label.mainText': 'Main AI messages',
  'label.agentText': 'Messages per subagent',
  'label.userText': 'My messages',
  'label.pageSize': 'Messages per page',
  'label.textMax': 'Max characters per message',
  'label.paletteDark': 'Dark theme palette',
  'label.paletteLight': 'Light theme palette',
  'label.bubbleMain': 'Main AI bubble',
  'label.bubbleUser': 'My bubble',
  'label.members': 'Per member (name color / bubble color)',
  'label.memberName': 'Main AI',
  'label.memberSelf': 'Me',
  'label.hoverTitle': 'Hover card',
  'label.hoverSize': 'Card size',
  'label.stylesTitle': 'Group colors',
  'label.namesTitle': 'Names',
  'tab.group': 'Group chat',
  'tab.groupHint': 'Traffic between the main AI and its subagents',
  'msg.loading': 'Loading…',
  'msg.empty': 'No subagent activity in this chat yet.',
  'msg.noSession': 'Open a chat first.',
  'msg.unbound': 'No session',
  'msg.loadFailed': 'Failed to load',
  'msg.noSubagents': 'No subagents yet',
  'msg.followTheme': 'Follow theme',
  'msg.custom': 'Custom',
  'name.ai': 'Main AI',
  'name.self': 'Me',
  'kind.task': 'Task',
  'kind.report': 'Report',
}

let translate: ((key: string) => string) | null = null

/** 注册字典（拿不到 locale 服务就算了，回落中文）。 */
export function registerI18n(ctx: any): void {
  try {
    if (!ctx?.locale || typeof ctx.locale.register !== 'function') return
    ctx.effect(() => ctx.locale.register(NS, { zh, en }))
    if (typeof ctx.locale.bind === 'function') {
      const bound = ctx.locale.bind(NS)
      if (typeof bound === 'function') translate = bound as (key: string) => string
    }
  } catch {
    translate = null
  }
}

/** 取一条文案：优先 locale 服务，取不到或等于 key 时回落中文。 */
export function tr(key: string): string {
  const fallback = zh[key] ?? key
  try {
    const value = translate?.(key)
    if (typeof value === 'string' && value !== '' && value !== key) return value
  } catch { /* ignore */ }
  return fallback
}
