/**
 * Host 半离线冒烟测试：用假的 ctx.webServer 收集路由，再用假 req/res 打一遍。
 * 数据目录指向 /tmp（用完即删），不碰真实 $DSH_HOME。
 * 运行：npm run smoke
 */
process.env.DSH_HOME = '/tmp/dsh-avatar-plus-smoke'

import { Readable } from 'node:stream'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { zstdCompressSync } from 'node:zlib'

rmSync('/tmp/dsh-avatar-plus-smoke', { recursive: true, force: true })

const mod = await import('../lib/index.js')
const routes = new Map()
const ctx = {
  webServer: { register: (opts) => { routes.set(opts.path, opts.handler); return () => {} } },
  effect: (fn) => { fn() },
}
mod.apply(ctx)
console.log('注册的路由:', [...routes.keys()].join(', '))

function call(path, { method = 'GET', body, host = '127.0.0.1:3080', origin, fetchSite } = {}) {
  return new Promise((resolve) => {
    const headers = { host }
    if (origin) headers.origin = origin
    if (fetchSite) headers['sec-fetch-site'] = fetchSite
    const req = Readable.from(body === undefined ? [] : [Buffer.from(body)])
    req.method = method
    req.url = path
    req.headers = headers
    const chunks = []
    const res = {
      status: 0,
      headers: {},
      writeHead(status, h) { this.status = status; if (h) this.headers = h; return this },
      end(data) {
        if (data !== undefined && data !== null) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)))
        resolve({ status: this.status, headers: this.headers, body: Buffer.concat(chunks) })
      },
    }
    const handler = routes.get(path.split('?')[0])
    if (!handler) { resolve({ status: 0, headers: {}, body: Buffer.from('no route') }); return }
    handler(req, res)
  })
}

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AF+7lPWAAAAAElFTkSuQmCC'
const results = []
const check = (name, ok, extra = '') => { results.push([name, ok]); console.log(`${ok ? '✔' : '✘'} ${name}${extra ? '  ' + extra : ''}`) }

// 1) 默认设置 + 可用性（全新数据目录：两侧都没有头像）
let r = await call('/dsh-avatar-plus/settings')
let payload = JSON.parse(r.body.toString())
check('GET /settings 200 且结构完整',
  r.status === 200 && payload.settings.ai && payload.settings.user && payload.settings.plugin
  && Object.keys(payload.settings).sort().join(',') === 'ai,group,hover,names,plugin,sessions,user')
check('全新环境下两侧 available 均为 false',
  payload.available.ai === false && payload.available.user === false, JSON.stringify(payload.available))

// 2) 写设置：clamp + 丢弃未知节
r = await call('/dsh-avatar-plus/settings', { method: 'POST', body: JSON.stringify({ ai: { avatarSize: 999 }, ui: { foldGlobal: 'folded' } }) })
const settings = JSON.parse(r.body.toString()).settings
check('POST /settings clamp 到 128 且丢弃旧节', settings.ai.avatarSize === 128 && settings.ui === undefined)

// 3) 没有上传图时不提供默认图
r = await call('/dsh-avatar-plus/avatar?kind=ai')
check('未上传 AI 头像时 GET 404（无内置默认图）', r.status === 404)

// 4) 非法 kind → 400
r = await call('/dsh-avatar-plus/avatar?kind=whatever')
check('GET /avatar?kind=whatever 400', r.status === 400)

// 5) 上传 AI 头像 → available 翻真 → 再取回
r = await call('/dsh-avatar-plus/avatar-upload', { method: 'POST', body: JSON.stringify({ kind: 'ai', dataUrl: `data:image/png;base64,${PNG_1x1}` }) })
const uploadRes = JSON.parse(r.body.toString())
check('POST /avatar-upload 200 且 available.ai 变 true', r.status === 200 && uploadRes.ok === true && uploadRes.available.ai === true)
check('上传文件落到数据目录', existsSync('/tmp/dsh-avatar-plus-smoke/dsh-avatar-plus/avatar-ai.png'))
r = await call('/dsh-avatar-plus/avatar?kind=ai')
check('GET /avatar?kind=ai 返回上传图', r.status === 200 && r.headers['Content-Type'] === 'image/png' && r.body.equals(Buffer.from(PNG_1x1, 'base64')))

// 6) 用户头像仍为空
r = await call('/dsh-avatar-plus/avatar?kind=user')
check('用户头像未上传仍 404', r.status === 404)

// 7) 上传用户头像后两侧都可用
r = await call('/dsh-avatar-plus/avatar-upload', { method: 'POST', body: JSON.stringify({ kind: 'user', dataUrl: `data:image/webp;base64,${PNG_1x1}` }) })
check('POST /avatar-upload 用户侧 200', r.status === 200)
check('按扩展名落盘 avatar-user.webp', existsSync('/tmp/dsh-avatar-plus-smoke/dsh-avatar-plus/avatar-user.webp'))
r = await call('/dsh-avatar-plus/settings')
check('GET /settings available 双 true', JSON.parse(r.body.toString()).available.ai === true && JSON.parse(r.body.toString()).available.user === true)

// 8) 非法上传 → 400
r = await call('/dsh-avatar-plus/avatar-upload', { method: 'POST', body: JSON.stringify({ kind: 'user', dataUrl: 'data:image/svg+xml;base64,AAAA' }) })
check('POST /avatar-upload 非法 dataUrl 400', r.status === 400)
r = await call('/dsh-avatar-plus/avatar-upload', { method: 'POST', body: JSON.stringify({ kind: 'nope', dataUrl: `data:image/png;base64,${PNG_1x1}` }) })
check('POST /avatar-upload 非法 kind 400', r.status === 400)

// 9) 信任边界
r = await call('/dsh-avatar-plus/settings', { host: 'evil.example.com' })
check('非回环 Host 403', r.status === 403)
r = await call('/dsh-avatar-plus/settings', { host: '127.0.0.1:3080', origin: 'http://evil.example.com' })
check('跨站 Origin 403', r.status === 403)

// 11) 会话级头像：上传 → 只在该会话命中 → 删除
const SID = 'session-aaa-bbb'
r = await call(`/dsh-avatar-plus/avatar-upload`, { method: 'POST', body: JSON.stringify({ kind: 'ai', sessionId: SID, dataUrl: `data:image/png;base64,${PNG_1x1}` }) })
check('POST /avatar-upload 带 sessionId 200', r.status === 200 && JSON.parse(r.body.toString()).session === SID)
check('会话图片按 session-<id>-ai 落盘', existsSync(`/tmp/dsh-avatar-plus-smoke/dsh-avatar-plus/session-${SID}-ai.png`))

r = await call(`/dsh-avatar-plus/settings?session=${SID}`)
const scoped = JSON.parse(r.body.toString())
check('GET /settings?session 返回会话摘要', Array.isArray(scoped.sessions) && scoped.sessions.some((item) => item.id === SID && item.ai === true))

r = await call(`/dsh-avatar-plus/avatar?kind=ai&session=${SID}`)
check('GET /avatar?session 返回该会话的图', r.status === 200 && r.body.equals(Buffer.from(PNG_1x1, 'base64')))
r = await call(`/dsh-avatar-plus/avatar?kind=ai&session=session-other`)
check('别的会话回退全局图', r.status === 200 && r.body.equals(Buffer.from(PNG_1x1, 'base64')))

r = await call('/dsh-avatar-plus/avatar-upload', { method: 'POST', body: JSON.stringify({ kind: 'ai', sessionId: 'bad id', dataUrl: `data:image/png;base64,${PNG_1x1}` }) })
check('非法 sessionId 400', r.status === 400)

r = await call('/dsh-avatar-plus/settings', { method: 'POST', body: JSON.stringify({ removeSessions: [SID] }) })
const afterRemove = JSON.parse(r.body.toString())
check('removeSessions 清掉设置与会话图', r.status === 200 && afterRemove.sessions.length === 0
  && !existsSync(`/tmp/dsh-avatar-plus-smoke/dsh-avatar-plus/session-${SID}-ai.png`))

// 12) 客户端诊断写入
r = await call('/dsh-avatar-plus/diag', { method: 'POST', body: JSON.stringify({ event: 'smoke', sessionId: SID }) })
check('POST /diag 200 且 diag.log 落盘', r.status === 200 && existsSync('/tmp/dsh-avatar-plus-smoke/dsh-avatar-plus/diag.log'))

// 13) 设置落盘
const stored = JSON.parse(readFileSync('/tmp/dsh-avatar-plus-smoke/dsh-avatar-plus/settings.json', 'utf8'))
check('settings.json 落盘且无旧节', stored.ai.avatarSize === 128 && stored.ui === undefined)

// 13) 群聊时间线：造一份父/子会话日志，验证 /group 能把派活与汇报串起来
const logDir = '/tmp/dsh-avatar-plus-smoke/sessions/ws'
const parentId = 'session-smoke-parent'
const childId = 'child-smoke-1'
const writeLog = (sid, records) => {
  mkdirSync(`${logDir}/${sid}`, { recursive: true })
  const body = records.map((r) => JSON.stringify(r)).join('\n') + '\n'
  writeFileSync(`${logDir}/${sid}/session.v4.jsonl.zstd`, zstdCompressSync(Buffer.from(body, 'utf8')))
}
const subCall = 'call_smoke_sub'
writeLog(parentId, [
  { type: 'user/message', time: 1000, data: { content: [{ type: 'text', text: '帮我查' }], source: { kind: 'user' } } },
  { type: 'assistant/message', time: 1100, data: { message: { content: [{ type: 'text', text: '我派个子智能体去看。' }] } } },
  { type: 'tool/call', time: 1200, data: { callId: subCall, name: 'subagent', arguments: JSON.stringify({ description: '侦察 X', prompt: '去看 X' }) } },
  { type: 'subagent/catalog', time: 1210, data: { childId, label: '侦察 X' } },
  { type: 'tool/result', time: 1500, data: { message: { toolCallId: subCall, content: [{ type: 'text', text: 'X 一切正常' }] } } },
])
writeLog(childId, [
  { type: 'user/message', time: 1220, data: { content: [{ type: 'text', text: '去看 X' }], source: { kind: 'user' } } },
  { type: 'assistant/message', time: 1300, data: { message: { content: [{ type: 'text', text: 'X 看完了' }] } } },
])
r = await call(`/dsh-avatar-plus/group?session=${parentId}`)
const group = JSON.parse(r.body.toString())
check('GET /group 200 且串出派活 + 汇报',
  r.status === 200 && group.ok === true && group.entries.some((e) => e.kind === 'task')
  && group.entries.some((e) => e.kind === 'report' && e.text.includes('一切正常')))
check('GET /group 带上子智能体列表', Array.isArray(group.children) && group.children[0]?.childId === childId)
check('GET /group 并入子智能体自己的话', group.entries.some((e) => e.role === 'subagent' && e.kind === 'text' && e.text.includes('看完了')))
// 13b) 增量：子会话日志追加新记录后，带 since 的请求应该只返回新条目
const firstLast = group.entries.reduce((max, e) => Math.max(max, e.time), 0)
// 真实日志是「往后追加一帧」，这里也追加一帧（不重写整个文件）
appendFileSync(
  `${logDir}/${childId}/session.v4.jsonl.zstd`,
  zstdCompressSync(Buffer.from(JSON.stringify({ type: 'assistant/message', time: 1800,
    data: { message: { content: [{ type: 'text', text: '第二句：还在跑' }] } } }) + '\n', 'utf8')),
)
r = await call(`/dsh-avatar-plus/group?session=${parentId}&since=${firstLast}`)
const inc = JSON.parse(r.body.toString())
check('GET /group 增量能拿到子智能体新发言',
  r.status === 200 && inc.unchanged === false
  && inc.entries.some((e) => e.role === 'subagent' && e.text.includes('还在跑')))

// 14) 请求来源守卫：跨站浏览器请求（Sec-Fetch-Site: cross-site）必须 403
r = await call('/dsh-avatar-plus/settings', { fetchSite: 'cross-site' })
check('跨站请求被拒（403）', r.status === 403)
r = await call('/dsh-avatar-plus/settings', { fetchSite: 'same-origin' })
check('同源请求放行（200）', r.status === 200)
r = await call('/dsh-avatar-plus/settings', { origin: 'https://evil.example' , fetchSite: 'same-origin' })
check('同源站但 Origin 不符也被拒（403）', r.status === 403)
r = await call('/dsh-avatar-plus/settings', { host: 'evil.example:3080' })
check('Host 非本机回环被拒（403）', r.status === 403)

r = await call('/dsh-avatar-plus/group')
check('GET /group 缺 session 400', r.status === 400)
r = await call('/dsh-avatar-plus/group?session=session-no-such')
check('GET /group 不存在的会话返回空时间线', r.status === 200 && JSON.parse(r.body.toString()).entries.length === 0)

// 14) 设置落盘
const failed = results.filter(([, ok]) => !ok)
console.log(`\n共 ${results.length} 项，失败 ${failed.length} 项`)
rmSync('/tmp/dsh-avatar-plus-smoke', { recursive: true, force: true })
process.exit(failed.length === 0 ? 0 : 1)
