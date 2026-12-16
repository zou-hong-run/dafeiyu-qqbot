import test from 'node:test'
import assert from 'node:assert/strict'
import { clearHooks, emitHook, listHooks, registerHook } from '../src/ops/hooks.js'

test.afterEach(() => clearHooks())

test('钩子可以补充上下文和修改工具输入', async () => {
  registerHook('PreToolUse', () => ({ additionalContext: '注意参数', updatedInput: { cwd: 'tmp' } }))
  const result = await emitHook('PreToolUse', { tool: 'shell', input: {} })
  assert.equal(result.blocked, false)
  assert.deepEqual(result.additionalContext, ['注意参数'])
  assert.deepEqual(result.updatedInput, { cwd: 'tmp' })
})

test('钩子 block 会阻断并停止后续钩子', async () => {
  let called = false
  registerHook('PreToolUse', () => ({ block: true, reason: '危险命令' }))
  registerHook('PreToolUse', () => {
    called = true
    return {}
  })
  const result = await emitHook('PreToolUse', { tool: 'shell' })
  assert.equal(result.blocked, true)
  assert.equal(result.reason, '危险命令')
  assert.equal(called, false)
})

test('matcher 按工具名或通配符过滤', async () => {
  registerHook('PreToolUse', () => ({ block: true, reason: 'no' }), { matcher: 'shell' })
  assert.equal((await emitHook('PreToolUse', { tool: 'read_file' })).blocked, false)
  assert.equal((await emitHook('PreToolUse', { tool: 'shell' })).blocked, true)
})

test('钩子抛错不会影响主流程，只记录错误', async () => {
  registerHook('PostToolUse', () => {
    throw new Error('boom')
  })
  const result = await emitHook('PostToolUse', { tool: 'shell' })
  assert.equal(result.blocked, false)
  assert.deepEqual(result.errors, ['boom'])
})

test('注册返回取消函数，clearHooks 清空事件', () => {
  const off = registerHook('Stop', () => ({}))
  assert.equal(listHooks('Stop'), 1)
  off()
  assert.equal(listHooks('Stop'), 0)
  registerHook('Stop', () => ({}))
  clearHooks('Stop')
  assert.equal(listHooks('Stop'), 0)
})
