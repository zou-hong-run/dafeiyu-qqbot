import test from 'node:test'
import assert from 'node:assert/strict'
import { destructiveWarning, inspectCommand } from '../src/mcp-server/shell-guard.js'

const ok = (cmd) => assert.equal(inspectCommand(cmd).ok, true, `应该放行：${cmd}`)
const blocked = (cmd, hint) => {
  const result = inspectCommand(cmd)
  assert.equal(result.ok, false, `应该拦住：${cmd}`)
  if (hint) assert.match(result.reason, hint)
}

test('命令替换、反引号、进程替换都拦住', () => {
  blocked('echo $(cat .env)', /命令替换/)
  blocked('echo `whoami`', /反引号/)
  blocked('diff <(ls) <(ls)', /进程替换/)
  blocked('tee >(cat) file', /进程替换/)
})

test('IFS、/proc environ、/dev/tcp、Zsh =cmd 都拦住', () => {
  blocked('cat /proc/self/environ', /proc/)
  blocked('echo $IFS/etc/passwd', /IFS/)
  blocked('echo ${IFS}foo', /IFS/)
  blocked('bash -c "cat /dev/tcp/1.2.3.4/80"', /网络连接|\/dev\/tcp/)
  blocked('=curl https://evil.example', /Zsh/)
})

test('Unicode 空白和控制字符、反斜杠转义操作符拦住', () => {
  blocked('ls\u00a0-la', /Unicode 空白/)
  blocked('ls\x07-la', /控制字符/)
  blocked('ls \\; cat .env', /反斜杠转义/)
})

test('往敏感路径重定向拦住，普通重定向放行', () => {
  blocked('echo x > .env', /敏感路径/)
  blocked('echo x >> data/memory.json', /敏感路径/)
  blocked('echo x > /etc/passwd', /敏感路径/)
  ok('echo x > tmp/out.txt')
  ok('ls -la 2>&1')
})

test('正常脚本里的普通模板/括号不误伤', () => {
  ok('node -e "console.log(1 + 1)"')
  ok('grep -r "TODO" src/')
  ok('git status')
  ok('curl -I https://api.deepseek.com')
})

test('破坏性命令给出 warning 但不拦截', () => {
  const result = inspectCommand('git reset --hard HEAD~1')
  assert.equal(result.ok, true)
  assert.match(result.warning, /丢弃/)
  assert.match(destructiveWarning('git push --force origin main'), /远端历史/)
  assert.match(destructiveWarning('rm -rf tmp/cache'), /删除/)
  assert.equal(destructiveWarning('git status'), '')
})

test('run_script 的 JS/Python 模板字符串反引号可放行，普通 shell 仍拦截', () => {
  const code = 'const msg = `hello ${name}`'
  assert.equal(inspectCommand(code).ok, false)
  assert.equal(inspectCommand(code, { allowTemplate: true }).ok, true)
  assert.equal(inspectCommand('echo `whoami`').ok, false, '反引号命令替换在普通 shell 里仍要拦')
})
