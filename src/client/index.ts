/**
 * dsh-avatar-plus —— Client 半入口：样式注入、DOM 层装卸、会话探针、设置入口注册、设置加载。
 *
 * 两个入口：
 *  - settings.section      「设置 → 左侧边栏 → 头像」一页（全局 + 当前会话 + 已配置会话）
 *  - conversation.composer.dock  会话作用域里的空探针：只为拿到当前对话的 sessionId
 *    （slot props 由宿主按 session 绑定注入，见 dsh-client-ui-session 的 session 作用域适配器）
 */
import { useEffect, useRef } from 'react'
import { getSettings, loadSettings, notify, reportDiag, setCurrentSession, setLayerSync } from './state.js'
import { decorateStats, scheduleProcessRows, startLayer, stopLayer } from './dom-layer.js'
import { STYLES } from './styles.js'
import { AvatarPanel } from './panel.js'
import { openGroupTab, registerGroupTab } from './group-tab.js'
import { registerI18n, tr } from './i18n.js'

/** 需要的客户端服务：slots + 右侧边栏的 TAB 注册表与导航控制器。 */
export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight', 'locale']

/** 打开侧边栏里的「群聊」TAB（设置页按钮用）。 */
export { openGroupTab }

/** 会话探针：拿到 props.sessionId 写进全局状态，卸载时清掉。 */
function SessionProbe(props: any): null {
  const id = typeof props?.sessionId === 'string' ? props.sessionId : ''
  const last = useRef('')
  useEffect(() => {
    last.current = id
    setCurrentSession(id)
    reportDiag({ event: 'session', sessionId: id, stats: decorateStats() })
    return () => {
      // 只有"当前还是这个会话"时才清；切到别的会话时那边会立即写入新 id。
      if (last.current === id) setCurrentSession('')
    }
  }, [id])
  return null
}

export function apply(ctx: any): void {
  // 1) 样式注入（停用态下设置面板仍需要）
  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.plugin = 'dsh-avatar-plus'
    style.textContent = STYLES
    document.head.appendChild(style)
    return () => { style.remove() }
  })

  // 2) DOM 层随「启用」开关动态装卸；插件卸载时兜底停层
  ctx.effect(() => () => stopLayer())
  setLayerSync(() => {
    if (getSettings().plugin.enabled !== false) {
      startLayer()
      scheduleProcessRows()
    } else {
      stopLayer()
    }
  })

  // 3) 设置入口：只保留「设置 → 左侧边栏」一节
  //    order 16 落在官方分区 general=0 / models=10 / plugins=15 / agent-presets=20 之间
  //    label 是字符串（shell 直接渲染，不调用函数；见 dsh-client-ui-settings 的 slots 契约）
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'dsh-avatar-plus',
    order: 16,
    label: tr('section.title'),
  }, AvatarPanel))

  // 4) 会话探针：会话作用域的 slot 会收到 sessionId；内容为空，只负责把 id 报给状态层
  ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
    name: 'conversation.composer.dock',
    id: 'dsh-avatar-plus-session',
    order: 1000,
  }, SessionProbe))

  // 5) 多语言字典
  registerI18n(ctx)

  // 6) 群聊页：右侧边栏的一个 TAB（不再挤占对话宽度）
  registerGroupTab(ctx)

  // 7) 加载设置并同步层状态
  loadSettings()
  notify()
}
