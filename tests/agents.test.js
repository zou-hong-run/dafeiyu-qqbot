import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AGENT_TYPES,
  buildAgentSystemPrompt,
  filterToolsForAgent,
  isToolAllowedForAgent,
  normalizeAgentType,
  parseVerifyVerdict,
} from '../src/tasks/agents.js'

const tool = (name) => ({ type: 'function', function: { name, description: name, parameters: {} } })
const TOOLS = ['read_file', 'grep', 'shell', 'write_file', 'edit_file', 'send_image', 'search', 'start_task'].map(tool)

test('normalizeAgentType：未知值退回 general', () => {
  assert.deepEqual(AGENT_TYPES, ['general', 'explore', 'verify'])
  assert.equal(normalizeAgentType('Explore'), 'explore')
  assert.equal(normalizeAgentType('verify'), 'verify')
  assert.equal(normalizeAgentType('nope'), 'general')
  assert.equal(normalizeAgentType(''), 'general')
})

test('explore 只允许只读工具，看不到写文件和 shell', () => {
  const names = filterToolsForAgent(TOOLS, 'explore').map((item) => item.function.name)
  assert.ok(names.includes('read_file'))
  assert.ok(names.includes('grep'))
  assert.ok(names.includes('search'))
  for (const forbidden of ['shell', 'write_file', 'edit_file', 'send_image', 'start_task']) {
    assert.equal(names.includes(forbidden), false, `explore 不该有 ${forbidden}`)
  }
})

test('verify 允许运行 shell 验证，但仍禁止写文件和发消息', () => {
  const names = filterToolsForAgent(TOOLS, 'verify').map((item) => item.function.name)
  assert.ok(names.includes('shell'))
  assert.ok(names.includes('grep'))
  for (const forbidden of ['write_file', 'edit_file', 'send_image', 'start_task']) {
    assert.equal(names.includes(forbidden), false, `verify 不该有 ${forbidden}`)
  }
})

test('general 不限制工具', () => {
  assert.equal(filterToolsForAgent(TOOLS, 'general').length, TOOLS.length)
  assert.equal(isToolAllowedForAgent('write_file', 'general'), true)
})

test('子代理提示词包含关键约束与输出格式', () => {
  assert.match(buildAgentSystemPrompt('explore'), /只读/)
  const verify = buildAgentSystemPrompt('verify')
  assert.match(verify, /VERDICT: PASS/)
  assert.match(verify, /禁止修改/)
  assert.match(buildAgentSystemPrompt('general', '基础提示'), /基础提示/)
})

test('parseVerifyVerdict 解析单独的结论行', () => {
  assert.equal(parseVerifyVerdict('检查通过\nVERDICT: PASS'), 'PASS')
  assert.equal(parseVerifyVerdict('结论\n verdict: fail '), 'FAIL')
  assert.equal(parseVerifyVerdict('VERDICT: PARTIAL'), 'PARTIAL')
  assert.equal(parseVerifyVerdict('没有结论行'), '')
})
