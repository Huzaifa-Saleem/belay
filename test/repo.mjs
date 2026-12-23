import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import {
  accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const helper = fileURLToPath(new URL('../plugin/lib/belay.mjs', import.meta.url))
export const shim = fileURLToPath(new URL('../plugin/bin/belay', import.meta.url))
const fakeBin = fileURLToPath(new URL('./fake-bin/', import.meta.url))
// Fail closed if a source archive or checkout lost the executable bit.
accessSync(join(fakeBin, 'codex'), constants.X_OK)

// On macOS skip the xcrun shim, which probes Xcode for every disposable HOME.
const gitDir = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim()
const gitBin = existsSync(join(gitDir, 'git')) ? gitDir + ':' : ''

export function repo(t, { files = { 'base.txt': 'base\n' }, config = {}, trust = true } = {}) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'belay test ')))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const gitOnly = join(tmp, 'git-only')
  mkdirSync(gitOnly)
  const gitPath = (gitBin + process.env.PATH).split(':').map(dir => join(dir, 'git')).find(existsSync)
  symlinkSync(realpathSync(gitPath), join(gitOnly, 'git'))
  const root = join(tmp, 'project')
  mkdirSync(root)
  // Isolate Git identity, excludes, hooks, signing settings and the worker executable.
  const env = {
    HOME: tmp, PATH: fakeBin + ':' + gitBin + process.env.PATH, TMPDIR: tmp,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', LC_ALL: 'C',
    GIT_AUTHOR_NAME: 'Belay Test', GIT_COMMITTER_NAME: 'Belay Test',
    GIT_AUTHOR_EMAIL: 'test@example.org', GIT_COMMITTER_EMAIL: 'test@example.org',
    NODE_TEST_CONTEXT: 'child-v8',
  }
  function write(path, contents) {
    const dest = resolve(root, path)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, contents)
  }
  function read(path) {
    return readFileSync(resolve(root, path), 'utf8')
  }
  function git(...args) {
    return execFileSync('git', args, { env, cwd: root, encoding: 'utf8' }).trimEnd()
  }
  git('init', '-q', '-b', 'main')
  for (const [file, data] of Object.entries(files)) write(file, data)
  if (Object.keys(config).length) write('belay.json', JSON.stringify(config))
  git('add', '-A')
  git('commit', '--allow-empty', '-qm', 'Initial')

  function options({ cwd = root, env: extra, input = '' }) {
    return { cwd, env: { ...env, ...extra }, input, encoding: 'utf8', timeout: 40000 }
  }
  function check(args, { code = 0 }, { status, stdout, stderr }) {
    assert.equal(status, code, `belay ${args.join(' ')}\n${stderr}\n${stdout}`)
    return { status, stdout, stderr }
  }
  function run(args, opts = {}) {
    const res = spawnSync(process.execPath, [helper, ...args], options(opts))
    if (res.error) throw res.error
    return check(args, opts, res)
  }
  function json(args, opts) {
    return JSON.parse(run([...args, '--json'], opts).stdout)
  }
  async function asyncRun(args, opts = {}) {
    const res = await new Promise(resolve => {
      const child = execFile(process.execPath, [helper, ...args], options(opts),
        (error, stdout, stderr) => resolve({ status: error?.code ?? 0, stdout, stderr }))
      child.stdin.end(opts.input ?? '')
    })
    return check(args, opts, res)
  }
  function start(title = 'Example') {
    return json(['mission', 'start', '--title', title])
  }
  function add(id, name, own = ['**'], vendor = 'claude', extraArgs = []) {
    const brief = join(tmp, `${name}.md`)
    write(brief, `Build ${name}\n`)
    return json(['piece', 'add', id, name, '--vendor', vendor, '--brief-file', brief,
      ...own.flatMap(pattern => ['--own', pattern]), ...extraArgs])
  }
  if (trust && (config.proof?.length || config.setup?.length)) run(['trust'])
  return { root, tmp, gitOnly, env, run, json, asyncRun, git, start, add, write, read }
}
