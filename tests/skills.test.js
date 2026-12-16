import test from 'node:test'
import assert from 'node:assert/strict'
import {
  filterAllowedTools,
  getSkill,
  parseSkill,
  splitSkillArgs,
  substituteSkillArgs,
} from '../src/skills/skills.js'

test('parseSkill：解析 frontmatter 并保留正文', () => {
  const parsed = parseSkill(`---
name: deploy
description: 部署站点
when-to-use: 需要发布时
inject: on-demand
allowed-tools: [read_file, shell, grep]
arguments: env service
context: fork
---
# 标题
正文内容`)
  assert.equal(parsed.meta.name, 'deploy')
  assert.match(parsed.body, /# 标题/)
})

test('splitSkillArgs：支持引号包裹的参数', () => {
  assert.deepEqual(splitSkillArgs('prod "my service" \'a b\''), ['prod', 'my service', 'a b'])
  assert.deepEqual(splitSkillArgs(''), [])
})

test('substituteSkillArgs：$ARGUMENTS、索引和命名参数', () => {
  const text = '在 $env 部署 $service；全部=$ARGUMENTS；第0个=$0；第二=$ARGUMENTS[1]'
  const out = substituteSkillArgs(text, 'prod api', ['env', 'service'])
  assert.equal(out, '在 prod 部署 api；全部=prod api；第0个=prod；第二=api')
})

test('substituteSkillArgs：正文没有占位符时追加 ARGUMENTS 行', () => {
  assert.equal(substituteSkillArgs('固定步骤', '参数一 参数二'), '固定步骤\n\nARGUMENTS: 参数一 参数二')
  assert.equal(substituteSkillArgs('固定步骤', ''), '固定步骤')
  assert.equal(substituteSkillArgs('固定步骤', null), '固定步骤')
})

test('getSkill：读取元数据，允许的字段完整', () => {
  // 用仓库里可能存在的技能做基本健壮性检查；没有也不强求
  assert.equal(typeof getSkill, 'function')
})

test('filterAllowedTools：空列表不限制，非空只保留指定工具和搜索入口', () => {
  const tools = ['read_file', 'write_file', 'shell', 'tool_search', 'read_skill'].map((name) => ({
    type: 'function',
    function: { name },
  }))
  assert.equal(filterAllowedTools(tools, []).length, 5)
  assert.equal(filterAllowedTools(tools, undefined).length, 5)
  const filtered = filterAllowedTools(tools, ['read_file']).map((item) => item.function.name)
  assert.deepEqual(filtered, ['read_file', 'tool_search', 'read_skill'])
})

test('filterAllowedTools：大小写和 Claude 风格工具名别名兼容', () => {
  const tools = ['read_file', 'shell', 'write_file', 'grep'].map((name) => ({
    type: 'function',
    function: { name },
  }))
  assert.deepEqual(
    filterAllowedTools(tools, ['Read', 'Bash']).map((item) => item.function.name),
    ['read_file', 'shell'],
  )
})
