import test from 'node:test'
import assert from 'node:assert/strict'
import { formatToolSearchResult, parseToolQuery, searchTools } from '../src/chat/tool-search.js'

const schema = (name, description, extra = {}) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: { type: 'object', properties: { x: { type: 'string' } }, ...extra },
  },
})

const CATALOG = [
  schema('github_create_issue', 'Create a GitHub issue in a repository'),
  schema('slack_send_message', 'Send a message to a Slack channel'),
  schema('weather_lookup', 'Look up weather forecast by city'),
]

test('parseToolQuery：select 语法解析多个工具名', () => {
  const parsed = parseToolQuery('select:weather_lookup, slack_send_message')
  assert.equal(parsed.mode, 'select')
  assert.deepEqual(parsed.names, ['weather_lookup', 'slack_send_message'])
})

test('parseToolQuery：+ 必含词与普通关键词分离', () => {
  const parsed = parseToolQuery('+slack send')
  assert.equal(parsed.mode, 'search')
  assert.deepEqual(parsed.required, ['slack'])
  assert.deepEqual(parsed.terms, ['send'])
})

test('searchTools：select 精确命中，并报告不存在的工具', () => {
  const result = searchTools(CATALOG, 'select:weather_lookup,nope')
  assert.equal(result.matches.length, 1)
  assert.equal(result.matches[0].function.name, 'weather_lookup')
  assert.deepEqual(result.missing, ['nope'])
})

test('searchTools：关键词按名称优先排序', () => {
  const result = searchTools(CATALOG, 'slack')
  assert.equal(result.matches[0].function.name, 'slack_send_message')
})

test('searchTools：描述里的词也能命中，但排名低于名称命中', () => {
  const catalog = [schema('foo_bar', 'can send a message'), schema('send_mail', 'send email')]
  const result = searchTools(catalog, 'send')
  assert.equal(result.matches[0].function.name, 'send_mail')
  assert.equal(result.matches.length, 2)
})

test('searchTools：+ 必含词过滤掉不含该词的工具', () => {
  const result = searchTools(CATALOG, '+slack weather')
  assert.equal(result.matches.length, 0, 'slack 是必含词，weather_lookup 不该入选')
})

test('searchTools：maxResults 生效', () => {
  const result = searchTools(CATALOG, 'message', 1)
  assert.ok(result.matches.length <= 1)
})

test('searchTools：无匹配时返回空数组', () => {
  const result = searchTools(CATALOG, 'nonexistent')
  assert.equal(result.matches.length, 0)
})

test('formatToolSearchResult：返回可解析的 function schema 块', () => {
  const result = searchTools(CATALOG, 'select:weather_lookup')
  const text = formatToolSearchResult(result)
  assert.match(text, /<functions>/)
  const line = text.split('\n').find((item) => item.startsWith('<function>'))
  const json = line.slice('<function>'.length, -'</function>'.length)
  const schemaJson = JSON.parse(json)
  assert.equal(schemaJson.name, 'weather_lookup')
  assert.equal(schemaJson.parameters.type, 'object')
})

test('formatToolSearchResult：没有匹配时给出提示和缺失名单', () => {
  const text = formatToolSearchResult(searchTools(CATALOG, 'select:nope'))
  assert.match(text, /没有这些工具：nope/)
})

test('attachDeferredToolHint 把外部工具名附加到 tool_search 描述里', async () => {
  const { attachDeferredToolHint, formatDeferredToolHint } = await import('../src/chat/tool-search.js')
  const local = [{ type: 'function', function: { name: 'tool_search', description: '搜索工具', parameters: {} } }]
  const hinted = attachDeferredToolHint(local, CATALOG)
  assert.match(hinted[0].function.description, /weather_lookup/)
  assert.match(hinted[0].function.description, /select:工具名/)
  assert.match(formatDeferredToolHint(CATALOG), /slack_send_message/)
  assert.equal(formatDeferredToolHint([]), '')
  assert.equal(attachDeferredToolHint(local, [])[0].function.description, '搜索工具')
})
