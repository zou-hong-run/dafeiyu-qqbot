import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { globFiles, globToRegExp, grepFiles, matchGlob, readNumberedLines } from '../src/ops/fs-search.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-search-test-'))
fs.mkdirSync(path.join(root, 'src', 'deep'), { recursive: true })
fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true })
fs.writeFileSync(path.join(root, 'src', 'a.js'), 'const alpha = 1\nfunction hello() {}\n')
fs.writeFileSync(path.join(root, 'src', 'deep', 'b.md'), '# Title\nhello world\n')
fs.writeFileSync(path.join(root, 'node_modules', 'pkg', 'index.js'), 'hello from deps\n')
test.after(() => fs.rmSync(root, { recursive: true, force: true }))

test('globToRegExp：** 匹配多层目录，* 不跨目录', () => {
  const re = globToRegExp('src/**/*.js')
  assert.equal(re.test('src/a.js'), true)
  assert.equal(re.test('src/deep/b.js'), true)
  assert.equal(re.test('src/deep/b.md'), false)
  const single = globToRegExp('src/*.js')
  assert.equal(single.test('src/a.js'), true)
  assert.equal(single.test('src/deep/b.js'), false)
})

test('matchGlob：不带斜杠的 pattern 匹配文件名', () => {
  assert.equal(matchGlob('docs/readme.md', '*.md'), true)
  assert.equal(matchGlob('docs/readme.txt', '*.md'), false)
})

test('globFiles：跳过 node_modules，返回文件路径', () => {
  const files = globFiles(root, { pattern: '**/*' })
  const paths = files.map((item) => item.path)
  assert.ok(paths.includes('src/a.js'))
  assert.ok(paths.includes('src/deep/b.md'))
  assert.equal(paths.some((p) => p.startsWith('node_modules/')), false)
})

test('globFiles：limit 生效', () => {
  assert.equal(globFiles(root, { pattern: '**/*', limit: 1 }).length, 1)
})

test('grepFiles：content 模式返回 路径:行号: 内容', () => {
  const result = grepFiles(root, { pattern: 'hello' })
  assert.ok(result.lines.some((line) => line.startsWith('src/a.js:2:')))
  assert.ok(result.lines.some((line) => line.startsWith('src/deep/b.md:2:')))
  assert.equal(result.lines.some((line) => line.includes('node_modules')), false)
})

test('grepFiles：files_with_matches 和 count 模式', () => {
  const files = grepFiles(root, { pattern: 'hello', mode: 'files_with_matches' })
  assert.deepEqual(files.files.sort(), ['src/a.js', 'src/deep/b.md'])
  const counts = grepFiles(root, { pattern: 'hello', mode: 'count' })
  assert.ok(counts.counts.some((line) => line === 'src/a.js: 1'))
})

test('grepFiles：glob 过滤、大小写、literal 与非法正则', () => {
  assert.equal(grepFiles(root, { pattern: 'HELLO' }).count, 2)
  assert.equal(grepFiles(root, { pattern: 'HELLO', caseSensitive: true }).count, 0)
  assert.equal(grepFiles(root, { pattern: 'a.b', literal: true }).count, 0)
  assert.throws(() => grepFiles(root, { pattern: '(' }))
  assert.equal(grepFiles(root, { pattern: 'hello', glob: '*.md' }).count, 1)
})

test('readNumberedLines：行号、分段、剩余行提示', () => {
  const text = Array.from({ length: 5 }, (_, i) => `line-${i + 1}`).join('\n')
  const part = readNumberedLines(text, { startLine: 2, maxLines: 2 })
  assert.match(part.text, /^== 第 2-3 行 \/ 共 5 行 ==/)
  assert.match(part.text, /2\tline-2/)
  assert.match(part.text, /3\tline-3/)
  assert.match(part.text, /还有 2 行/)
  assert.equal(part.remaining, 2)

  const rest = readNumberedLines(text, { startLine: 4, maxLines: 10 })
  assert.match(rest.text, /4\tline-4/)
  assert.match(rest.text, /5\tline-5/)
  assert.doesNotMatch(rest.text, /还有/)
})

test('readNumberedLines：字符预算截断并提示继续位置', () => {
  const text = Array.from({ length: 10 }, () => 'x'.repeat(200)).join('\n')
  const part = readNumberedLines(text, { maxLines: 10, maxChars: 500 })
  assert.equal(part.truncated, true)
  assert.match(part.text, /达到读取上限/)
})

test('readNumberedLines：空文件不崩', () => {
  const result = readNumberedLines('', {})
  assert.match(result.text, /共 1 行/)
})
