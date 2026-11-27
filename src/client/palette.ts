/**
 * 配色与主题：群聊页和主聊天区的名字/气泡都从这里取色。
 *
 * 规则（与设置一致）：
 *  - 气泡色：成员自定义 > 色板（亮/暗两套，按主题自动选）
 *  - 名字色：成员名字色 > 成员气泡色 > 全局名字色 > 自己那颗气泡的颜色
 */
import { getSettings, type Settings } from './state.js'
import { agentColorIndex, type GroupPalette, type MemberStyle } from '../pure/settings.js'

export type ThemeMode = 'light' | 'dark'
export type MemberKey = 'main' | 'user' | string

let themeCache: ThemeMode | '' = ''
const listeners = new Set<(theme: ThemeMode) => void>()

/** 按主题背景色的亮度判断亮/暗。 */
export function detectTheme(): ThemeMode {
  try {
    const probe = document.createElement('span')
    probe.style.cssText = 'display:none;background:var(--dsw-alias-bg-base,#141414)'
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

export function currentTheme(): ThemeMode {
  if (themeCache === '') themeCache = detectTheme()
  return themeCache
}

/** 主题变化时通知订阅者（返回取消函数）。 */
export function onThemeChange(callback: (theme: ThemeMode) => void): () => void {
  listeners.add(callback)
  return () => { listeners.delete(callback) }
}

/** 手动检查一次（挂一次性的观察器即可）。 */
export function checkTheme(): void {
  const next = detectTheme()
  if (next === currentTheme()) { themeCache = next; return }
  themeCache = next
  for (const callback of listeners) {
    try { callback(next) } catch { /* ignore */ }
  }
}

/** 当前主题的色板（没有 palettes 字段的老配置回落到 palette）。 */
export function activePalette(settings: Settings = getSettings()): GroupPalette {
  return settings.group.palettes?.[currentTheme()] ?? settings.group.palette
}

/** 用 childId 算稳定的色板下标（实现在纯逻辑模块里，方便单测）。 */
export function paletteIndex(key: string, size: number): number {
  return agentColorIndex(key, size)
}

export function memberStyleFor(key: MemberKey, settings: Settings = getSettings()): MemberStyle | undefined {
  if (key === '' || key === undefined) return undefined
  return settings.group.members[key]
}

/** 某个成员（main / user / childId）在这一刻的气泡色；空串表示跟随主题。 */
export function bubbleColorFor(key: MemberKey, settings: Settings = getSettings()): string {
  const style = memberStyleFor(key, settings)
  if (style?.bubbleColor !== undefined && style.bubbleColor !== '') return style.bubbleColor
  const palette = activePalette(settings)
  if (key === 'main') return palette.main
  if (key === 'user') return palette.user
  if (key === '' || key === undefined) return ''
  return palette.agents[paletteIndex(key, palette.agents.length)] ?? ''
}

/** 名字色：成员名字色 > 自己的气泡色 > 全局名字色。 */
export function nameColorFor(key: MemberKey, settings: Settings = getSettings()): string {
  const style = memberStyleFor(key, settings)
  if (style?.nameColor !== undefined && style.nameColor !== '') return style.nameColor
  const bubble = bubbleColorFor(key, settings)
  if (bubble !== '') return bubble
  return settings.group.nameColor
}
