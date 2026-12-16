import test from 'node:test'
import assert from 'node:assert/strict'
import {
  evaluatePermission,
  inputTextOf,
  isDangerousAllowRule,
  parsePermissionRules,
  ruleMatches,
} from '../src/config/rules.js'

test('parsePermissionRules 解析 allow/deny/ask 三种规则并忽略注释', () => {
  const rules = parsePermissionRules(`
# 注释
allow:shell(git status:*)
deny:shell(rm -rf:*)
ask:write_file(config/*)
坏行
`)
  assert.equal(rules.length, 3)
  assert.deepEqual(rules[0], { action: 'allow', tool: 'shell', content: 'git status:*' })
  assert.deepEqual(rules[1], { action: 'deny', tool: 'shell', content: 'rm -rf:*' })
  assert.deepEqual(rules[2], { action: 'ask', tool: 'write_file', content: 'config/*' })
})

test('inputTextOf 优先取 command/path，其他序列化为 JSON', () => {
  assert.equal(inputTextOf({ command: 'git status', cwd: 'x' }), 'git status')
  assert.equal(inputTextOf({ path: 'src/a.js' }), 'src/a.js')
  assert.equal(inputTextOf('abc'), 'abc')
  assert.match(inputTextOf({ query: '天气' }), /天气/)
})

test('ruleMatches：前缀、通配符、精确匹配和空内容', () => {
  assert.equal(ruleMatches({ tool: 'shell', content: 'git status:*' }, 'shell', { command: 'git status' }), true)
  assert.equal(ruleMatches({ tool: 'shell', content: 'git status:*' }, 'shell', { command: 'git status -s' }), true)
  assert.equal(ruleMatches({ tool: 'shell', content: 'git status:*' }, 'shell', { command: 'git push' }), false)
  assert.equal(ruleMatches({ tool: 'read_file', content: 'src/*.js' }, 'read_file', { path: 'src/a.js' }), true)
  assert.equal(ruleMatches({ tool: 'read_file', content: 'src/*.js' }, 'read_file', { path: 'src/a/b.js' }), false)
  assert.equal(ruleMatches({ tool: 'shell' }, 'shell', { command: 'anything' }), true)
  assert.equal(ruleMatches({ tool: 'shell' }, 'other', { command: 'anything' }), false)
})

test('危险 allow 规则识别：无条件放行解释器前缀都算危险', () => {
  assert.equal(isDangerousAllowRule({ action: 'allow', tool: 'shell', content: '' }), true)
  assert.equal(isDangerousAllowRule({ action: 'allow', tool: 'shell', content: 'python:*' }), true)
  assert.equal(isDangerousAllowRule({ action: 'allow', tool: 'shell', content: 'node' }), true)
  assert.equal(isDangerousAllowRule({ action: 'allow', tool: 'shell', content: 'git status:*' }), false)
  assert.equal(isDangerousAllowRule({ action: 'deny', tool: 'shell', content: 'python:*' }), false)
})

test('evaluatePermission 优先级 deny > ask > allow', () => {
  const rules = [
    { action: 'allow', tool: 'shell', content: 'git status:*' },
    { action: 'ask', tool: 'shell', content: 'git status:*' },
    { action: 'deny', tool: 'shell', content: 'git status:*' },
  ]
  assert.equal(evaluatePermission(rules, 'shell', { command: 'git status' }).decision, 'deny')
  assert.equal(evaluatePermission(rules.slice(0, 2), 'shell', { command: 'git status' }).decision, 'ask')
  assert.equal(evaluatePermission(rules.slice(0, 1), 'shell', { command: 'git status' }).decision, 'allow')
  assert.equal(evaluatePermission(rules, 'shell', { command: 'ls' }).decision, 'none')
})

test('危险 allow 规则不会生效', () => {
  const rules = [{ action: 'allow', tool: 'shell', content: 'python:*' }]
  assert.equal(evaluatePermission(rules, 'shell', { command: 'python -c 1' }).decision, 'none')
})
