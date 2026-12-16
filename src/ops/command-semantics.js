// 命令退出码语义：grep/diff/find/test 的退出码 1 是正常结果，不是执行失败。

const BASE_COMMAND = /(?:^|[;&|]\s*|\n\s*)(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*(?:timeout\s+\S+\s+)?([A-Za-z0-9_.-]+)/

export function baseCommandOf(command) {
  const matched = String(command ?? '').trim().match(BASE_COMMAND)
  return matched ? matched[1] : ''
}

export function interpretExit(command, code) {
  const base = baseCommandOf(command)
  const exit = Number(code) || 0

  if (exit === 0) return { isError: false, note: '' }

  if (base === 'grep' || base === 'rg') {
    if (exit === 1) return { isError: false, note: '没有匹配到内容（退出码 1 不是失败）' }
    return { isError: true, note: '' }
  }
  if (base === 'diff' || base === 'cmp') {
    if (exit === 1) return { isError: false, note: '两边内容不同（退出码 1 不是失败）' }
    return { isError: true, note: '' }
  }
  if (base === 'find') {
    if (exit === 1) return { isError: false, note: '部分目录不可访问（退出码 1 不是失败）' }
    return { isError: true, note: '' }
  }
  if (base === 'test' || base === '[') {
    if (exit === 1) return { isError: false, note: '条件不成立（退出码 1 不是失败）' }
    return { isError: true, note: '' }
  }
  return { isError: true, note: '' }
}
