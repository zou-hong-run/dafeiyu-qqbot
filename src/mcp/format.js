// MCP resources / prompts 的纯文本格式化，方便模型阅读和单测。

export function formatResourceList(resources) {
  const list = Array.isArray(resources) ? resources : []
  if (list.length === 0) return '没有可用的 MCP resources。'
  return (
    `MCP resources（${list.length} 个）：\n` +
    list
      .map((item) => {
        const parts = [`- [${item.server || '?'}] ${item.uri}`]
        if (item.name) parts.push(`名称=${item.name}`)
        if (item.mimeType) parts.push(`类型=${item.mimeType}`)
        if (item.description) parts.push(`说明=${String(item.description).slice(0, 120)}`)
        return parts.join('｜')
      })
      .join('\n')
  )
}

export function formatPromptList(prompts) {
  const list = Array.isArray(prompts) ? prompts : []
  if (list.length === 0) return '没有可用的 MCP prompts。'
  return (
    `MCP prompts（${list.length} 个）：\n` +
    list
      .map((item) => {
        const args = (item.arguments ?? [])
          .map((arg) => `${arg.name}${arg.required ? '*' : ''}`)
          .join('、')
        return `- [${item.server || '?'}] ${item.name}${item.description ? `：${String(item.description).slice(0, 120)}` : ''}${args ? `（参数：${args}）` : ''}`
      })
      .join('\n')
  )
}

export function formatResourceContent(result) {
  const contents = Array.isArray(result?.contents) ? result.contents : []
  if (contents.length === 0) return '资源内容为空。'
  return contents
    .map((item) => {
      const header = item.uri ? `=== ${item.uri}${item.mimeType ? ` (${item.mimeType})` : ''} ===` : ''
      if (typeof item.text === 'string') return [header, item.text].filter(Boolean).join('\n')
      if (item.blob) return [header, `[二进制内容 ${String(item.blob).length} 字符 base64]`].filter(Boolean).join('\n')
      return header || '[空内容]'
    })
    .join('\n\n')
}

export function formatPromptResult(result) {
  const messages = Array.isArray(result?.messages) ? result.messages : []
  if (messages.length === 0) return 'prompt 返回为空。'
  return messages
    .map((message) => {
      const content = message?.content
      let text = ''
      if (typeof content === 'string') text = content
      else if (content?.type === 'text') text = String(content.text ?? '')
      else if (content?.type === 'resource') text = String(content.resource?.text ?? '[resource]')
      else if (content) text = JSON.stringify(content).slice(0, 2000)
      return `[${message?.role ?? 'user'}]\n${text}`
    })
    .join('\n\n')
}
