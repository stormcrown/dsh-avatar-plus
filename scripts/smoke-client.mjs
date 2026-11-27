/**
 * Client 半离线冒烟：用假的 window.__ModuleLoader__ / require('react') / DOM 跑一遍 apply()。
 *
 * 校验点：
 *  - bundle 的 load id 与包名一致；工厂返回 { inject, apply }
 *  - 样式注入（主样式）
 *  - 两个槽都注册了（settings.section + conversation.composer.dock 会话探针）
 *  - settings.section 的 label 是字符串（shell 直接渲染，不调用函数）
 *  - 会话探针把 props.sessionId 上报到 /diag
 *  - 群聊页注册成右侧边栏的 TAB（类型 + body + guide 入口）
 *
 * 运行：npm run smoke:client
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const code = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')

let captured
const win = {
  __ModuleLoader__: { load: (opts) => { captured = opts } },
  setTimeout: () => 0,
  clearTimeout: () => {},
  setInterval: () => 0,
  clearInterval: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
}

/** 通用 DOM 桩：够 apply() 与群聊页构建用。 */
const created = []
function el(tag) {
  const node = {
    tag, style: {}, dataset: {}, children: [], textContent: '', innerHTML: '', className: '', id: '',
    hidden: false, type: '', src: '', alt: '', loading: '', onerror: null, scrollTop: 0, scrollHeight: 0,
    append(...nodes) { for (const item of nodes) node.children.push(item); return node },
    appendChild(child) { node.children.push(child); return child },
    insertBefore(child) { node.children.unshift(child); return child },
    remove() {},
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute() { return null },
    querySelector() { return null }, querySelectorAll() { return [] },
    classList: {
      _set: new Set(),
      add(name) { this._set.add(name) },
      remove(name) { this._set.delete(name) },
      contains(name) { return this._set.has(name) },
      toggle(name, force) { if (force === undefined ? !this._set.has(name) : force) this._set.add(name); else this._set.delete(name) },
    },
  }
  return node
}
const body = el('body')
globalThis.document = {
  head: { appendChild: (n) => created.push(n) },
  body,
  createElement: el,
  createDocumentFragment: () => el('fragment'),
  addEventListener() {}, removeEventListener() {},
  querySelectorAll: () => [],
  querySelector: () => null,
  visibilityState: 'visible',
}
globalThis.window = win
globalThis.getComputedStyle = () => ({ overflowY: 'auto' })
globalThis.MutationObserver = class { observe() {} disconnect() {} }
globalThis.ResizeObserver = class { observe() {} disconnect() {} }

const fetched = []
globalThis.fetch = (url, init) => {
  fetched.push({ url: String(url), body: init?.body === undefined ? undefined : String(init.body) })
  return Promise.resolve({
    json: () => Promise.resolve({ ok: true, settings: {}, available: { ai: false, user: false }, sessions: [] }),
  })
}

new Function('window', 'document', 'MutationObserver', 'fetch', code)(
  globalThis.window, globalThis.document, globalThis.MutationObserver, globalThis.fetch,
)

if (captured === undefined) throw new Error('bundle 没有调用 __ModuleLoader__.load')
const fakeReact = {
  createElement: (type, props, ...kids) => ({ type, props, kids }),
  // 让 effect 立即执行：探针的写入路径才能被离线验证
  useEffect: (fn) => { const cleanup = fn(); return cleanup },
  useRef: (value) => ({ current: value }),
  useState: (value) => [value, () => {}],
}
const exported = captured.factory((id) => {
  if (id === 'react') return fakeReact
  throw new Error('意外的 require: ' + id)
})

const registrations = []
const tabTypes = []
const openedKinds = []
exported.apply({
  effect: (fn) => { const dispose = fn(); if (typeof dispose !== 'function') throw new Error('effect 没返回清理函数') },
  slots: {
    inject: (name, fn) => { fn() },
    register: (opts, Component) => { registrations.push({ opts, Component }) },
  },
  sidebarRightTabs: { register: (definition) => { tabTypes.push(definition); return () => {} } },
  sidebarRight: { openTab: (kind) => { openedKinds.push(kind) } },
})

const byName = (name) => registrations.find((item) => item.opts?.name === name)
const section = byName('settings.section')
const probe = byName('conversation.composer.dock')

// 会话探针：给它一个假 sessionId，验证它会写进状态层并上报诊断
if (typeof probe?.Component === 'function') probe.Component({ sessionId: 'session-probe-test' })
await new Promise((resolve) => setTimeout(resolve, 20))
const diagCall = fetched.find((item) => item.url.includes('/diag'))
const diagBody = diagCall?.body ?? ''

const tabBody = byName('sidebar.right.pane.tab')
const tabType = tabTypes[0]
const checks = [
  ['load id 等于包名', captured.id === 'dsh-avatar-plus'],
  ['工厂注入 slots + 侧边栏服务，并导出 apply', Array.isArray(exported.inject) && exported.inject.includes('slots')
    && exported.inject.includes('sidebarRightTabs') && typeof exported.apply === 'function'],
  ['主样式注入了', created.length === 1 && created.every((item) => item.dataset?.plugin?.startsWith('dsh-avatar-plus'))],
  ['注册 settings.section 槽', section !== undefined],
  ['settings.section id 等于包名', section?.opts?.id === 'dsh-avatar-plus'],
  ['order 是数字', typeof section?.opts?.order === 'number'],
  ['label 是字符串（shell 不调用函数）', typeof section?.opts?.label === 'string'],
  ['设置面板组件是函数', typeof section?.Component === 'function'],
  ['注册会话探针到 conversation.composer.dock', probe !== undefined],
  ['探针 id 独立（不与设置页冲突）', probe?.opts?.id === 'dsh-avatar-plus-session'],
  ['探针组件是函数', typeof probe?.Component === 'function'],
  ['三个槽注册（设置页 / 探针 / 群聊 TAB）', registrations.length === 3],
  ['探针把 sessionId 上报到 /diag', diagBody.includes('session-probe-test')],
  ['探针事件名是 session', diagBody.includes('"event":"session"')],
  ['群聊注册成 sidebar.right.pane.tab', tabBody?.opts?.name === 'sidebar.right.pane.tab' && tabBody?.opts?.key === 'dsh-avatar-plus/group'],
  ['群聊 TAB body 是函数', typeof tabBody?.Component === 'function'],
  ['注册了群聊 TAB 类型（kind/title/guide）', tabType?.kind === 'dsh-avatar-plus.group' && typeof tabType?.title === 'function' && Array.isArray(tabType?.guide) && tabType.guide[0]?.id === 'group'],
  ['类型标题是「群聊」', tabType?.title?.() === '群聊'],
  ['不再往 body 上挂浮动面板', body.children.every((item) => item.className !== 'dsh-av-split')],
]

let failed = 0
for (const [name, ok] of checks) {
  if (!ok) failed += 1
  console.log(`${ok ? '✔' : '✘'} ${name}`)
}
console.log(`\n共 ${checks.length} 项，失败 ${failed} 项`)
process.exit(failed === 0 ? 0 : 1)
