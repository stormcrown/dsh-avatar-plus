import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGroupFeed, collectSubagents, GROUP_TEXT_MAX } from '../src/pure/group.js'

const callId = 'call_00_sub1'

const parent = [
  { type: 'user/message', time: 1000, data: { content: [{ type: 'text', text: '帮我查一下' }], source: { kind: 'user' } } },
  {
    type: 'assistant/message',
    time: 1100,
    data: {
      message: {
        content: [
          { type: 'reasoning', text: '先派两个侦察任务' },
          { type: 'text', text: '我分头让两个子智能体去查。' },
          { type: 'tool-call', id: callId, name: 'subagent', arguments: JSON.stringify({ description: '侦察 A', prompt: '去看 A' }) },
        ],
      },
    },
  },
  { type: 'tool/call', time: 1101, data: { callId, name: 'subagent', arguments: JSON.stringify({ description: '侦察 A', prompt: '去看 A' }) } },
  { type: 'subagent/catalog', time: 1102, data: { childId: 'child-a', label: '侦察 A', mode: 'continuable' } },
  { type: 'tool/result', time: 1300, data: { toolCallId: callId, content: [{ type: 'text', text: 'A 的结论：没问题' }] } },
]

const children = {
  'child-a': [
    { type: 'user/message', time: 1103, data: { content: [{ type: 'text', text: '去看 A' }], source: { kind: 'user' } } },
    { type: 'assistant/message', time: 1200, data: { message: { content: [{ type: 'text', text: 'A 正在看文件…' }] } } },
    { type: 'assistant/message', time: 1250, data: { message: { content: [{ type: 'reasoning', text: '内部思考' }, { type: 'text', text: 'A 看完了，一切正常。' }] } } },
  ],
}

test('collectSubagents：从 tool/call + subagent/catalog 里配出子会话', () => {
  const refs = collectSubagents(parent as any)
  assert.deepEqual(refs.map(r => [r.callId, r.childId, r.label]), [[callId, 'child-a', '侦察 A']])
})

test('buildGroupFeed：派活 / 汇报 / 主 AI 正文 / 子智能体正文都进时间线且按时间排序', () => {
  const feed = buildGroupFeed(parent as any, children as any)
  const kinds = feed.map((item) => `${item.role}:${item.kind}`)
  assert.deepEqual(kinds, ['user:text', 'main:text', 'event:task', 'subagent:text', 'subagent:text', 'subagent:report'])
  const task = feed.find((item) => item.kind === 'task')
  assert.match(task?.text ?? '', /侦察 A/)
  assert.match(task?.text ?? '', /去看 A/)
  const report = feed.find((item) => item.kind === 'report')
  assert.equal(report?.text, 'A 的结论：没问题')
  assert.equal(report?.childId, 'child-a')
  // 子智能体的思考不进时间线
  assert.ok(!feed.some((item) => item.text.includes('内部思考')))
})

test('buildGroupFeed：同一段正文重复出现只留一条', () => {
  const records = [
    { type: 'assistant/message', time: 1, data: { message: { content: [{ type: 'text', text: '同一句话' }] } } },
    { type: 'assistant/message', time: 2, data: { message: { content: [{ type: 'text', text: '同一句话' }] } } },
  ]
  const feed = buildGroupFeed(records as any, {})
  assert.equal(feed.length, 1)
})

test('buildGroupFeed：超长正文被截断', () => {
  const long = 'x'.repeat(GROUP_TEXT_MAX + 50)
  const feed = buildGroupFeed([{ type: 'assistant/message', time: 1, data: { message: { content: [{ type: 'text', text: long }] } } }] as any, {})
  assert.equal(feed[0].text.length, GROUP_TEXT_MAX + 1)
  assert.ok(feed[0].text.endsWith('…'))
})

test('buildGroupFeed：没有子智能体时也返回主 AI 正文', () => {
  const feed = buildGroupFeed([
    { type: 'assistant/message', time: 5, data: { message: { content: [{ type: 'text', text: '只有一个 AI 在说话' }] } } },
  ] as any, {})
  assert.equal(feed.length, 1)
  assert.equal(feed[0].role, 'main')
})

test('collectSubagents：并发派活（两个 call、两个 catalog）按标签正确配对', () => {
  const records = [
    { type: 'tool/call', time: 1, data: { callId: 'c1', name: 'subagent', arguments: JSON.stringify({ description: '侦察 A', prompt: 'p1' }) } },
    { type: 'tool/call', time: 2, data: { callId: 'c2', name: 'subagent', arguments: JSON.stringify({ description: '侦察 B', prompt: 'p2' }) } },
    { type: 'subagent/catalog', time: 3, data: { childId: 'child-a', label: '侦察 A' } },
    { type: 'subagent/catalog', time: 4, data: { childId: 'child-b', label: '侦察 B' } },
  ]
  const refs = collectSubagents(records as any)
  assert.deepEqual(refs.map((r) => [r.callId, r.childId]), [['c1', 'child-a'], ['c2', 'child-b']])
})

test('buildGroupFeed：并发的两个子智能体各自有派活和汇报', () => {
  const records = [
    { type: 'tool/call', time: 10, data: { callId: 'c1', name: 'subagent', arguments: JSON.stringify({ description: 'A', prompt: 'do A' }) } },
    { type: 'tool/call', time: 11, data: { callId: 'c2', name: 'subagent', arguments: JSON.stringify({ description: 'B', prompt: 'do B' }) } },
    { type: 'subagent/catalog', time: 12, data: { childId: 'ca', label: 'A' } },
    { type: 'subagent/catalog', time: 13, data: { childId: 'cb', label: 'B' } },
    { type: 'tool/result', time: 14, data: { toolCallId: 'c1', content: [{ type: 'text', text: 'A 完成' }] } },
    { type: 'tool/result', time: 15, data: { toolCallId: 'c2', content: [{ type: 'text', text: 'B 完成' }] } },
  ]
  const feed = buildGroupFeed(records as any, {})
  const tasks = feed.filter((item) => item.kind === 'task').map((item) => item.name)
  const reports = feed.filter((item) => item.kind === 'report').map((item) => [item.name, item.text])
  assert.deepEqual(tasks.sort(), ['A', 'B'])
  assert.deepEqual(reports.sort(), [['A', 'A 完成'], ['B', 'B 完成']])
})

test('buildGroupFeed：兼容 spawn_teammate + team/member + 真实 tool/result 形状（data.message）', () => {
  const records = [
    { type: 'tool/call', time: 10, data: { callId: 'c9', name: 'spawn_teammate', arguments: JSON.stringify({ name: 'qinglan', description: '服务端（青岚）', prompt: '你是青岚' }) } },
    { type: 'team/member', time: 11, data: { member: { id: 'child-q', name: 'qinglan', description: '服务端（青岚）' } } },
    { type: 'subagent/catalog', time: 12, data: { childId: 'child-q', label: '服务端（青岚）' } },
    { type: 'tool/result', time: 13, data: { message: { toolCallId: 'c9', content: [{ type: 'text', text: '{"member":{"status":"running"}}' }] } } },
  ]
  const refs = collectSubagents(records as any)
  assert.deepEqual(refs.map((r) => [r.callId, r.childId, r.label]), [['c9', 'child-q', '服务端（青岚）']])
  const feed = buildGroupFeed(records as any, {})
  assert.deepEqual(feed.map((item) => item.kind), ['task', 'report'])
  assert.match(feed[0].text, /青岚/)
  assert.match(feed[1].text, /running/)
})

test('buildGroupFeed：只有 catalog 没有 tool/call 时，也补一条派活并保留子智能体发言', () => {
  const records = [
    { type: 'subagent/catalog', time: 20, data: { childId: 'child-x', label: '老会话里的子智能体' } },
  ]
  const children = {
    'child-x': [{ type: 'assistant/message', time: 21, data: { message: { content: [{ type: 'text', text: '我来了' }] } } }],
  }
  const feed = buildGroupFeed(records as any, children as any)
  assert.deepEqual(feed.map((item) => item.kind), ['task', 'text'])
  assert.equal(feed[0].name, '老会话里的子智能体')
  assert.equal(feed[1].text, '我来了')
})

test('buildGroupFeed：窗口大小可按 limits 调（主 AI 条数 / 单条字数）', () => {
  const records = Array.from({ length: 10 }, (_, i) => ({
    type: 'assistant/message', time: i, data: { message: { content: [{ type: 'text', text: 'x'.repeat(50) + '#' + i }] } },
  }))
  const wide = buildGroupFeed(records as any, {}, { mainText: 10, textMax: 4000 })
  assert.equal(wide.length, 10)
  const narrow = buildGroupFeed(records as any, {}, { mainText: 3, textMax: 10 })
  assert.equal(narrow.length, 3)
  assert.equal(narrow[0].text.length, 11) // 10 + 省略号
})

test('buildGroupFeed：事件条数上限独立控制', () => {
  const records = []
  for (let i = 0; i < 6; i += 1) {
    records.push({ type: 'tool/call', time: i * 3, data: { callId: 'c' + i, name: 'subagent', arguments: JSON.stringify({ description: 'A' + i, prompt: 'p' }) } })
    records.push({ type: 'subagent/catalog', time: i * 3 + 1, data: { childId: 'child-' + i, label: 'A' + i } })
  }
  const two = buildGroupFeed(records as any, {}, { maxEvents: 2 })
  assert.equal(two.filter((e) => e.kind === 'task').length, 2)
  const all = buildGroupFeed(records as any, {}, { maxEvents: 100 })
  assert.equal(all.filter((e) => e.kind === 'task').length, 6)
})
