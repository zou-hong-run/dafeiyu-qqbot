// 工具延迟加载：MCP 外部工具默认只暴露名字，模型需要时用 tool_search 取回完整 schema。
// 纯函数，不碰网络和文件，方便单测。

const TOKEN_SPLIT = /[^a-z0-9_\u4e00-\u9fff]+/i

function normalize(value) {
  return String(value ?? '').toLowerCase().trim()
}

function tokens(text) {
  return normalize(text)
    .split(TOKEN_SPLIT)
    .filter((part) => part.length > 0)
}

export function toolNameOf(tool) {
  return tool?.function?.name ?? tool?.name ?? ''
}

export function toolDescriptionOf(tool) {
  return tool?.function?.description ?? tool?.description ?? ''
}

/**
 * 解析查询：
 * - "select:foo,bar" 精确选择
 * - "+slack send" 必须包含 slack，再按 send 打分
 * - 其他关键词按名称/描述匹配打分
 */
export function parseToolQuery(query) {
  const raw = String(query ?? '').trim()
  if (/^select:/i.test(raw)) {
    return {
      mode: 'select',
      names: raw
        .slice('select:'.length)
        .split(/[,，\s]+/)
        .map((name) => name.trim())
        .filter(Boolean),
      required: [],
      terms: [],
    }
  }

  const parts = raw.split(/\s+/).filter(Boolean)
  const required = parts.filter((part) => part.startsWith('+') && part.length > 1).map((part) => part.slice(1).toLowerCase())
  const terms = parts.filter((part) => !part.startsWith('+')).map((part) => part.toLowerCase())
  return { mode: 'search', names: [], required, terms }
}

function scoreTool(tool, terms) {
  if (terms.length === 0) return 0
  const name = normalize(toolNameOf(tool))
  const description = normalize(toolDescriptionOf(tool))
  let score = 0

  for (const term of terms) {
    if (name === term) score += 100
    else if (name.includes(term)) score += 40
    if (description.includes(term)) score += 8
  }

  // 名称命中多个词比描述命中更值钱；同分时名称短的优先（通常更贴题）
  if (score > 0) score += Math.max(0, 10 - name.length / 8)
  return score
}

export function searchTools(catalog, query, maxResults = 5) {
  const list = Array.isArray(catalog) ? catalog : []
  const parsed = parseToolQuery(query)
  const limit = Math.max(1, Math.min(Number(maxResults) || 5, 20))

  if (parsed.mode === 'select') {
    const wanted = parsed.names.map((name) => name.toLowerCase())
    const matches = []
    const missing = []
    for (const name of wanted) {
      const hit = list.find((tool) => normalize(toolNameOf(tool)) === name)
      if (hit) matches.push(hit)
      else missing.push(name)
    }
    return { matches: matches.slice(0, limit), missing, total: list.length, query: String(query ?? '') }
  }

  const required = parsed.required
  const terms = parsed.terms
  const scored = []

  for (const tool of list) {
    const haystack = `${normalize(toolNameOf(tool))} ${normalize(toolDescriptionOf(tool))}`
    if (required.some((word) => !haystack.includes(word))) continue
    const score = scoreTool(tool, terms.length > 0 ? terms : required)
    if (score > 0) scored.push({ tool, score })
  }

  scored.sort((a, b) => b.score - a.score || toolNameOf(a.tool).localeCompare(toolNameOf(b.tool)))
  return {
    matches: scored.slice(0, limit).map((item) => item.tool),
    missing: [],
    total: list.length,
    query: String(query ?? ''),
  }
}

/** 给 tool_search 的说明附加当前延迟加载工具名单，避免模型不知道有哪些外部工具 */
export function formatDeferredToolHint(catalog) {
  const list = Array.isArray(catalog) ? catalog : []
  if (list.length === 0) return ''
  const lines = list.slice(0, 40).map((tool) => {
    const name = toolNameOf(tool)
    const desc = oneLine(toolDescriptionOf(tool)).slice(0, 80)
    return `- ${name}${desc ? `：${desc}` : ''}`
  })
  const more = list.length > 40 ? `\n…还有 ${list.length - 40} 个未列出` : ''
  return (
    '\n\n当前延迟加载的外部工具（先调用 tool_search 加载完整 schema 再调用；' +
    '可直接用 select:工具名）：\n' +
    lines.join('\n') +
    more
  )
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function attachDeferredToolHint(tools, catalog) {
  const list = Array.isArray(tools) ? tools : []
  const hint = formatDeferredToolHint(catalog)
  if (!hint) return list
  return list.map((tool) => {
    if (tool?.function?.name !== 'tool_search') return tool
    return {
      ...tool,
      function: {
        ...tool.function,
        description: `${String(tool.function.description ?? '')}${hint}`,
      },
    }
  })
}

export function formatToolSearchResult(result) {
  const matches = result?.matches ?? []
  const missing = result?.missing ?? []

  if (matches.length === 0) {
    const missNote = missing.length > 0 ? `没有这些工具：${missing.join('、')}。` : ''
    return `${missNote}没有匹配到可加载的工具（候选 ${result?.total ?? 0} 个）。换个关键词，或先用 list_mcp 看有哪些服务。`
  }

  const lines = matches.map((tool) => {
    const schema = {
      name: toolNameOf(tool),
      description: toolDescriptionOf(tool),
      parameters: tool?.function?.parameters ?? tool?.inputSchema ?? { type: 'object', properties: {} },
    }
    return `<function>${JSON.stringify(schema)}</function>`
  })

  const missNote = missing.length > 0 ? `\n未找到：${missing.join('、')}` : ''
  return (
    `已加载 ${matches.length} 个工具，下一轮起可以直接调用：\n<functions>\n${lines.join('\n')}\n</functions>${missNote}`
  )
}
