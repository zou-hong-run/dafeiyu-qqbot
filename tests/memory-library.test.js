import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildMemoryIndex,
  clearLibrary,
  consolidateLibrary,
  listLibrary,
  normalizeMemoryType,
  parseMemoryFile,
  recallLibrary,
  scanMemoryLibrary,
  selectRelevantMemories,
  slugifyTitle,
  useLibraryDir,
  writeMemory,
} from '../src/memory/library.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-lib-test-'))
useLibraryDir(root)
test.after(() => fs.rmSync(root, { recursive: true, force: true }))

test('normalizeMemoryType 与 slugifyTitle', () => {
  assert.equal(normalizeMemoryType('feedback'), 'feedback')
  assert.equal(normalizeMemoryType('unknown'), 'user')
  assert.equal(slugifyTitle('部署流程 Deploy!'), '部署流程-Deploy')
})

test('parseMemoryFile 解析 frontmatter 和正文', () => {
  const parsed = parseMemoryFile('---\nname: 偏好\ndescription: 喜欢短回答\ntype: user\n---\n正文')
  assert.equal(parsed.meta.type, 'user')
  assert.equal(parsed.content, '正文')
  assert.equal(parseMemoryFile('没有头').content, '没有头')
})

test('writeMemory 写文件、更新索引、同类型同名覆盖而不是重复', () => {
  const key = 'test:lib-write'
  clearLibrary(key)
  const first = writeMemory(key, { type: 'user', title: '用户偏好', content: '喜欢简短回答', description: '回答风格' })
  assert.equal(first.file, '用户偏好.md')
  const headers = scanMemoryLibrary(key)
  assert.equal(headers.length, 1)
  assert.equal(headers[0].type, 'user')
  const index = fs.readFileSync(path.join(root, 'test_lib-write', 'MEMORY.md'), 'utf8')
  assert.match(index, /- \[用户偏好\]\(用户偏好\.md\) — 回答风格/)

  const second = writeMemory(key, { type: 'user', title: '用户偏好', content: '喜欢更简短的回答' })
  assert.equal(second.file, first.file)
  assert.equal(listLibrary(key).length, 1, '同名同类型应覆盖')
  assert.match(recallLibrary(key, '简短回答', 5)[0].content, /更简短/)
})

test('不同分类的同名记忆不互相覆盖', () => {
  const key = 'test:lib-types'
  clearLibrary(key)
  writeMemory(key, { type: 'project', title: '部署', content: '项目部署到服务器 A' })
  writeMemory(key, { type: 'feedback', title: '部署', content: '部署前必须先跑测试' })
  assert.equal(listLibrary(key).length, 2)
  clearLibrary(key)
})

test('selectRelevantMemories 按关键词相关度选最多 5 条', () => {
  const headers = [
    { title: '天气偏好', description: '喜欢晴天', type: 'user', mtimeMs: Date.now() },
    { title: '部署流程', description: '发布到服务器需要备份', type: 'project', mtimeMs: Date.now() },
    { title: '回答风格', description: '简短回答不寒暄', type: 'feedback', mtimeMs: Date.now() },
  ]
  const selected = selectRelevantMemories(headers, '服务器部署怎么弄', 5)
  assert.equal(selected[0].title, '部署流程')
  assert.ok(selectRelevantMemories(headers, '服务器部署', 1).length <= 1)
  assert.equal(selectRelevantMemories(headers, '', 2).length, 2)
})

test('buildMemoryIndex 限制行数和字节数', () => {
  const huge = Array.from({ length: 300 }, (_, i) => ({
    title: `主题${i}`,
    description: '描述'.repeat(50),
    file: `f${i}.md`,
  }))
  const index = buildMemoryIndex(huge)
  const lines = index.split('\n')
  assert.ok(lines.length <= 205)
  assert.ok(index.length <= 26_000)
})

test('recallLibrary 跨会话隔离', () => {
  const key = 'test:lib-isolation-a'
  clearLibrary(key)
  clearLibrary('test:lib-isolation-b')
  writeMemory(key, { type: 'reference', title: '监控面板', content: 'grafana.example.com' })
  assert.equal(recallLibrary('test:lib-isolation-b', '监控面板').length, 0)
  assert.equal(recallLibrary(key, '监控面板').length, 1)
  clearLibrary(key)
})

test('consolidateLibrary 满足时间和会话门槛后整理并加状态', () => {
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-consolidate-'))
  try {
    for (let i = 0; i < 5; i += 1) {
      const dir = path.join(root2, `s${i}`)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(
        path.join(dir, 'a.md'),
        '---\nname: 主题\ndescription: 描述\ntype: user\n---\n内容\n',
        'utf8',
      )
      fs.writeFileSync(path.join(dir, 'b.md'), '---\nname: 主题\n---\n重复\n', 'utf8')
      fs.writeFileSync(path.join(dir, 'MEMORY.md'), '旧索引', 'utf8')
    }
    const tooEarly = consolidateLibrary({ minHours: 24, minSessions: 5, now: Date.now(), root: root2 })
    assert.equal(tooEarly.ran, true, '首次没有上次时间，只要会话数达标应执行')
    const again = consolidateLibrary({ minHours: 24, minSessions: 5, now: Date.now() + 1000, root: root2 })
    assert.equal(again.ran, false, '不到 24 小时不重复整理')
    const later = consolidateLibrary({ minHours: 24, minSessions: 5, now: Date.now() + 25 * 3600_000, root: root2 })
    assert.equal(later.ran, false, '没有新会话也不整理')
    assert.equal(later.reason.includes('新增会话'), true)

    const index = fs.readFileSync(path.join(root2, 's0', 'MEMORY.md'), 'utf8')
    assert.match(index, /主题/)
    assert.equal((index.match(/主题/g) ?? []).length, 1, '重复索引项应去重')
  } finally {
    fs.rmSync(root2, { recursive: true, force: true })
  }
})

test('forgetLibrary 按关键词删除分类记忆并重建索引', async () => {
  const { forgetLibrary } = await import('../src/memory/library.js')
  const key = 'test:lib-forget'
  clearLibrary(key)
  writeMemory(key, { type: 'user', title: '旧偏好', content: '喜欢喝咖啡' })
  writeMemory(key, { type: 'project', title: '部署信息', content: '服务器地址 example.com' })
  const removed = forgetLibrary(key, '咖啡')
  assert.deepEqual(removed, ['旧偏好'])
  assert.equal(listLibrary(key).length, 1)
  const index = fs.readFileSync(path.join(root, 'test_lib-forget', 'MEMORY.md'), 'utf8')
  assert.doesNotMatch(index, /旧偏好/)
  assert.match(index, /部署信息/)
  clearLibrary(key)
})
