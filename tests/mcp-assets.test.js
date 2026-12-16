import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatPromptList,
  formatPromptResult,
  formatResourceContent,
  formatResourceList,
} from '../src/mcp/format.js'

test('formatResourceList 列出服务、uri、类型与说明', () => {
  const text = formatResourceList([
    { server: 'docs', uri: 'file:///a.md', name: 'a', mimeType: 'text/markdown', description: '说明' },
  ])
  assert.match(text, /\[docs\] file:\/\/\/a\.md/)
  assert.match(text, /text\/markdown/)
  assert.equal(formatResourceList([]), '没有可用的 MCP resources。')
})

test('formatPromptList 标出必填参数', () => {
  const text = formatPromptList([
    { server: 's', name: 'review', description: '审查', arguments: [{ name: 'file', required: true }, { name: 'lang' }] },
  ])
  assert.match(text, /review/)
  assert.match(text, /file\*、lang/)
})

test('formatResourceContent 输出文本并说明二进制内容', () => {
  const text = formatResourceContent({
    contents: [
      { uri: 'a', mimeType: 'text/plain', text: 'hello' },
      { uri: 'b', blob: 'AAAA' },
    ],
  })
  assert.match(text, /hello/)
  assert.match(text, /二进制内容 4 字符 base64/)
})

test('formatPromptResult 拼接 role 和 content', () => {
  const text = formatPromptResult({
    messages: [
      { role: 'user', content: { type: 'text', text: '问题' } },
      { role: 'assistant', content: '回答' },
    ],
  })
  assert.match(text, /\[user\]\n问题/)
  assert.match(text, /\[assistant\]\n回答/)
})
