// 生命周期钩子：代码或插件可注册 PreToolUse / PostToolUse / UserPromptSubmit 等回调。
// 钩子返回 {block, reason} 可拦截调用；返回 {additionalContext} 会附在结果后。

export const HOOK_EVENTS = [
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'UserPromptSubmit',
  'Stop',
]

const registry = new Map()

export function registerHook(event, handler, { matcher = '' } = {}) {
  const name = String(event ?? '')
  if (!name || typeof handler !== 'function') throw new Error('registerHook 需要事件名和回调函数')
  const list = registry.get(name) ?? []
  const entry = { handler, matcher: String(matcher ?? '') }
  list.push(entry)
  registry.set(name, list)
  return () => {
    const current = registry.get(name) ?? []
    registry.set(
      name,
      current.filter((item) => item !== entry),
    )
  }
}

export function clearHooks(event) {
  if (event) registry.delete(event)
  else registry.clear()
}

export function listHooks(event) {
  return (registry.get(String(event ?? '')) ?? []).length
}

function matchesMatcher(matcher, payload) {
  if (!matcher) return true
  const tool = String(payload?.tool ?? '')
  if (matcher === tool) return true
  if (matcher.includes('*')) {
    const re = new RegExp(
      `^${matcher
        .split('*')
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*')}$`,
    )
    return re.test(tool)
  }
  return false
}

/** 依次执行事件钩子，聚合阻断/上下文/输入修改 */
export async function emitHook(event, payload = {}) {
  const result = {
    blocked: false,
    reason: '',
    additionalContext: [],
    updatedInput: null,
    errors: [],
  }
  const hooks = [...(registry.get(String(event ?? '')) ?? [])]
  for (const entry of hooks) {
    if (!matchesMatcher(entry.matcher, payload)) continue
    try {
      const out = await entry.handler(payload)
      if (!out || typeof out !== 'object') continue
      if (out.block || out.blocked) {
        result.blocked = true
        result.reason = String(out.reason ?? out.message ?? '被钩子拦截')
        break
      }
      if (out.additionalContext) result.additionalContext.push(String(out.additionalContext))
      if (out.updatedInput && typeof out.updatedInput === 'object') {
        result.updatedInput = { ...(result.updatedInput ?? {}), ...out.updatedInput }
      }
    } catch (error) {
      result.errors.push(String(error?.message ?? error))
    }
  }
  return result
}
