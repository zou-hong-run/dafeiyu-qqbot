import test from 'node:test'
import assert from 'node:assert/strict'
import { baseCommandOf, interpretExit } from '../src/ops/command-semantics.js'

test('baseCommandOf 识别命令名，忽略环境变量和 timeout', () => {
  assert.equal(baseCommandOf('grep -r TODO src/'), 'grep')
  assert.equal(baseCommandOf('FOO=1 timeout 10 grep x file'), 'grep')
  assert.equal(baseCommandOf('ls && grep x y'), 'ls')
})

test('grep/rg 退出码 1 不是错误，2 才是', () => {
  assert.equal(interpretExit('grep -r x src', 1).isError, false)
  assert.equal(interpretExit('rg x', 1).isError, false)
  assert.equal(interpretExit('grep x file', 2).isError, true)
  assert.match(interpretExit('grep x file', 1).note, /不是失败/)
})

test('diff/find/test 退出码 1 不判错误', () => {
  assert.equal(interpretExit('diff a b', 1).isError, false)
  assert.equal(interpretExit('find . -name x', 1).isError, false)
  assert.equal(interpretExit('test -f x', 1).isError, false)
  assert.equal(interpretExit('find . -name x', 2).isError, true)
})

test('普通命令非零退出码仍是错误，0 永远成功', () => {
  assert.equal(interpretExit('node app.js', 1).isError, true)
  assert.equal(interpretExit('grep x file', 0).isError, false)
})
