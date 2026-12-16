import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCompactPrompt,
  buildSpillMessage,
  clearCompactState,
  extractCompactSummary,
  formatRestoreReminder,
  shrinkOldToolResults,
  trackReadFile,
  trackReadSkill,
} from '../src/chat/compact.js'

test('摘要提示包含九段要求与已有摘要', () => {
  const prompt = buildCompactPrompt('上一版摘要', '用户：改一下')
  assert.match(prompt, /<analysis>/)
  assert.match(prompt, /<summary>/)
  assert.match(prompt, /主要请求与意图/)
  assert.match(prompt, /待办与未完成/)
  assert.match(prompt, /上一版摘要/)
  assert.match(prompt, /用户：改一下/)
})

test('extractCompactSummary 去掉 analysis 草稿，只留 summary 正文', () => {
  const raw = '<analysis>草稿内容</analysis>\n<summary>\n正式摘要\n</summary>'
  assert.equal(extractCompactSummary(raw), '正式摘要')
})

test('extractCompactSummary 没有标签时也能去掉 analysis 块', () => {
  assert.equal(extractCompactSummary('<analysis>x</analysis> 正文'), '正文')
  assert.equal(extractCompactSummary('纯文本摘要'), '纯文本摘要')
  assert.equal(extractCompactSummary(''), '')
})

test('shrinkOldToolResults 只清理较早的超长工具结果，保留最近几条', () => {
  const messages = []
  for (let i = 0; i < 8; i += 1) {
    messages.push({ role: 'tool', tool_call_id: `c${i}`, content: 'x'.repeat(1200) })
  }
  const changed = shrinkOldToolResults(messages, { keepRecent: 3, minChars: 800 })
  assert.equal(changed, 5)
  assert.match(messages[0].content, /旧工具结果已清理/)
  assert.equal(messages[5].content.length, 1200, '最近 3 条要保留')
  assert.equal(messages[7].content.length, 1200)
})

test('shrinkOldToolResults 不动非工具消息和短内容', () => {
  const messages = [
    { role: 'user', content: 'x'.repeat(2000) },
    { role: 'tool', content: 'short' },
    { role: 'tool', content: 'y'.repeat(1000) },
  ]
  const changed = shrinkOldToolResults(messages, { keepRecent: 0, minChars: 800 })
  assert.equal(changed, 1)
  assert.equal(messages[0].content.length, 2000)
  assert.equal(messages[1].content, 'short')
})

test('buildSpillMessage 给出预览、全文大小、行数和读法', () => {
  const text = Array.from({ length: 200 }, (_, i) => `第${i}行 ${'x'.repeat(30)}`).join('\n')
  const msg = buildSpillMessage(text, 'tmp/tool-output/a.txt')
  assert.match(msg, /tmp\/tool-output\/a\.txt/)
  assert.match(msg, /read_file/)
  assert.match(msg, /共 \d+ 字符 \/ 200 行/)
  assert.ok(msg.length < text.length)
})

test('压缩线索：记录最近文件和技能，并能生成提醒', () => {
  const key = 'test:compact-state'
  clearCompactState(key)
  trackReadFile(key, 'src/a.js')
  trackReadFile(key, 'src/b.js')
  trackReadSkill(key, 'deploy', '步骤一\n步骤二')
  const reminder = formatRestoreReminder(key)
  assert.match(reminder, /src\/b\.js、src\/a\.js/)
  assert.match(reminder, /### deploy/)
  clearCompactState(key)
  assert.equal(formatRestoreReminder(key), '')
})
