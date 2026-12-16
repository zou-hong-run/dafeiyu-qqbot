// 参数级权限规则：allow/deny/ask + 工具名(内容)。
// 规则文本示例：
//   deny:shell(rm -rf:*)
//   allow:shell(git status:*)
//   allow:read_file(src/*)
// 优先级：deny > ask > allow。

export const RULE_ACTIONS = ['allow', 'deny', 'ask']

// 允许放行任意代码的危险前缀：这些规则不能自动 allow 高危工具（否则等于绕过管理员白名单）
const DANGEROUS_ALLOW_PREFIXES = [
  'python', 'python3', 'python2', 'node', 'deno', 'bun', 'tsx', 'ruby', 'perl', 'php', 'lua',
  'bash', 'sh', 'zsh', 'fish', 'eval', 'exec', 'env', 'xargs', 'sudo', 'ssh', 'curl', 'wget',
  'npm run', 'pnpm run', 'yarn run', 'bun run', 'npx', 'bunx',
]

export function parsePermissionRule(line) {
  const raw = String(line ?? '').trim()
  if (!raw || raw.startsWith('#')) return null

  const matched = raw.match(/^(allow|deny|ask)\s*[:：]\s*([A-Za-z0-9_.-]+)(?:\((.*)\))?$/)
  if (!matched) return null

  const action = matched[1].toLowerCase()
  const tool = matched[2]
  const content = (matched[3] ?? '').trim()
  return { action, tool, content }
}

export function parsePermissionRules(text) {
  const rules = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const rule = parsePermissionRule(line)
    if (rule) rules.push(rule)
  }
  return rules
}

function escapeRegexChars(part) {
  let out = ''
  for (const ch of String(part)) {
    out += '\\^$.*+?()[]{}|'.includes(ch) ? `\\${ch}` : ch
  }
  return out
}



/** 取用于匹配的输入文本：shell 用 command，文件工具用 path，其余用 JSON */
export function inputTextOf(input) {
  if (input === undefined || input === null) return ''
  if (typeof input === 'string') return input
  if (typeof input.command === 'string') return input.command
  if (typeof input.path === 'string') return input.path
  try {
    return JSON.stringify(input)
  } catch {
    return String(input)
  }
}

export function ruleMatches(rule, toolName, input) {
  if (!rule || rule.tool !== toolName) return false
  if (!rule.content) return true

  const value = inputTextOf(input)
  if (rule.content.endsWith(':*')) {
    const prefix = rule.content.slice(0, -2).trim()
    return value === prefix || value.startsWith(`${prefix} `) || value.startsWith(`${prefix}\t`)
  }
  if (rule.content.includes('*')) {
    const wildcard = rule.content.includes('/') ? '[^/]*' : '.*'
    const escaped = rule.content.split('*').map(escapeRegexChars).join(wildcard)
    return new RegExp(`^${escaped}$`).test(value)
  }
  return value === rule.content
}

export function isDangerousAllowRule(rule) {
  if (!rule || rule.action !== 'allow') return false
  // 整个工具无条件放行（没有内容限制）的规则，只有非高危工具才安全；这里作为保守判定
  if (!rule.content) return true

  const content = rule.content.trim().toLowerCase()
  for (const prefix of DANGEROUS_ALLOW_PREFIXES) {
    if (content === prefix || content === `${prefix}:*` || content.startsWith(`${prefix} `) || content.startsWith(`${prefix}:`)) {
      return true
    }
    if (content.startsWith(`${prefix}*`)) return true
  }
  return false
}

export function evaluatePermission(rules, toolName, input) {
  const matched = (Array.isArray(rules) ? rules : []).filter((rule) => ruleMatches(rule, toolName, input))
  const deny = matched.find((rule) => rule.action === 'deny')
  if (deny) return { decision: 'deny', rule: deny, reason: `命中 deny 规则：${deny.tool}${deny.content ? `(${deny.content})` : ''}` }
  const ask = matched.find((rule) => rule.action === 'ask')
  if (ask) return { decision: 'ask', rule: ask, reason: `命中 ask 规则：${ask.tool}${ask.content ? `(${ask.content})` : ''}` }
  const allow = matched.find((rule) => rule.action === 'allow' && !isDangerousAllowRule(rule))
  if (allow) return { decision: 'allow', rule: allow, reason: `命中 allow 规则：${allow.tool}${allow.content ? `(${allow.content})` : ''}` }
  return { decision: 'none', rule: null, reason: '' }
}
