import assert from 'node:assert/strict'
import { cpSync, existsSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { repo } from './repo.mjs'

function record(r, mission) {
  return JSON.parse(r.read(join(mission.dir, 'mission.json')))
}

// Simulate historical or interrupted state without creating a record mismatch.
function restoreRecord(r, mission, saved) {
  const json = JSON.stringify(saved, null, 2) + '\n'
  r.write(join(mission.dir, 'mission.json'), json)
  r.write(join(r.root, '.git/belay', saved.id + '.json'), json)
}

function proofLogs(r, mission) {
  const folder = join(mission.dir, 'proofs')
  return readdirSync(folder).map(file => r.read(join(folder, file))).join('\n')
}

test('setup runs once per worktree and again before proof with --setup', t => {
  const command = 'printf "%s\\n" "$CI" "$BELAY_ROOT" "$BELAY_MISSION" "$PWD"'
  const r = repo(t, {
    files: { '.gitignore': '.setup\n' },
    config: { setup: [command + ' >> .setup'], proof: [command, 'env'] },
  })
  const m = r.start()
  const piece = r.add(m.id, 'api-2')
  const expected = cwd => `1\n${r.root}\n${m.id}\n${cwd}\n`
  const env = {
    GIT_DIR: '/invalid', GIT_COMMON_DIR: '/invalid', GIT_WORK_TREE: '/invalid',
    GIT_INDEX_FILE: '/invalid', GIT_PREFIX: 'wrong/', NODE_TEST_CONTEXT: 'child-v8',
  }
  const { results } = r.json(['prove', m.id, piece.name], { env })
  assert.equal(results[0].tail, expected(piece.worktree))
  assert.doesNotMatch(results[1].tail, /^(?:GIT_(?:DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|PREFIX)|NODE_TEST_CONTEXT)=/m)
  for (const cwd of [m.integration.worktree, piece.worktree]) {
    assert.equal(r.read(join(cwd, '.setup')), expected(cwd))
  }
  const again = r.json(['prove', m.id, piece.name, '--setup', '--cmd', 'cat .setup'], { env })
  assert.equal(again.results.at(-1).tail, expected(piece.worktree).repeat(2))
  assert.equal(r.read(join(m.integration.worktree, '.setup')), expected(m.integration.worktree))
  assert.equal(existsSync(join(r.root, '.setup')), false)
  assert.equal(r.read(join(m.dir, 'briefs/api-2.md')), 'Build api-2\n')
})

test('ownership normalizes leading ./ and trailing slashes before matching and checking overlap', t => {
  const r = repo(t, { config: { protect: ['./docs/private/'] } })
  const m = r.start()
  const p = r.add(m.id, 'docs', ['docs/'])
  assert.deepEqual(record(r, m).pieces.docs.own, ['docs'])
  const add = ['piece', 'add', m.id, 'other', '--vendor', 'claude', '--brief-file', p.brief]
  for (const own of ['./docs/**', 'docs', './docs/next.md', 'docs/new.md', 'docs/*.txt']) {
    assert.match(r.run([...add, '--own', own], { code: 1 }).stderr, /docs/)
  }
  const lib = r.add(m.id, 'lib', ['./lib/**'])
  r.write(join(lib.worktree, 'lib/new.js'), 'owned')
  assert.deepEqual(r.json(['check', m.id, lib.name]).outside, [])
  r.write(join(p.worktree, 'docs/new.md'), 'mine')
  r.write(join(p.worktree, 'docs/private/new.md'), 'protected')
  const check = r.json(['check', m.id, p.name], { code: 2 })
  assert.deepEqual(check.outside, ['docs/private/new.md'])
})

test('ownership rejects identical patterns and patterns sharing an existing file', t => {
  const r = repo(t, { files: { 'src/nested/a界.js': 'content' } })
  const { id } = r.start()
  const first = r.add(id, 'first', ['src/**/a?.js', 'future/*.md'])
  const brief = join(r.tmp, 'second.md')
  r.write(brief, 'Build second')
  const add = ['piece', 'add', id, 'second', '--vendor', 'claude', '--brief-file', brief]
  for (const glob of ['src', 'future/*.md']) {
    const { stderr } = r.run([...add, '--own', glob], { code: 1 })
    assert.match(stderr, /first/)
  }
  r.write(join(first.worktree, 'future/notes.md'), 'new since the mission started')
  assert.match(r.run([...add, '--own', 'future/notes.*'], { code: 1 }).stderr, /first/)
  r.run(add, { code: 1 })
  r.run(['piece', 'add', id, '../bad', '--vendor', 'codex', '--own', 'other', '--brief-file', brief], { code: 1 })
  r.run([...add, '--own', 'future/*.txt'])
})

test('ownership rejects possible overlaps before files exist and permits disjoint prefixes and suffixes', t => {
  const r = repo(t)
  const { id } = r.start()
  const p = r.add(id, 'first', ['src/**', 'assets/a/**', 'types/*.ts'])
  const add = ['piece', 'add', id, 'other', '--vendor', 'claude', '--brief-file', p.brief]
  for (const glob of ['src/new.js', 'assets/*/new.css', 'types/*.spec.ts']) {
    assert.match(r.run([...add, '--own', glob], { code: 1 }).stderr, /first/)
  }
  r.add(id, 'other', ['assets/b/**', 'types/*.css'])
})

test('concurrent additions, proofs and lands preserve both updates and both merge commits', async t => {
  const r = repo(t, { config: { proof: ['sleep 0.2'] } })
  const m = r.start()
  const names = ['one', 'two']
  await Promise.all(names.map(name => {
    const brief = join(r.tmp, name + '.md')
    r.write(brief, name)
    return r.asyncRun(['piece', 'add', m.id, name, '--own', name, '--vendor', 'codex', '--brief-file', brief])
  }))
  const { pieces } = record(r, m)
  assert.deepEqual(Object.keys(pieces).sort(), names)
  for (const name of names) r.write(join(pieces[name].worktree, name), name)
  await Promise.all(names.map(name => r.asyncRun(['prove', m.id, name])))
  await Promise.all(names.map(name => r.asyncRun(['land', m.id, name])))
  const after = record(r, m)
  assert.equal(after.integration.head, r.git('rev-parse', m.integration.branch))
  for (const name of names) {
    const piece = after.pieces[name]
    assert.ok(piece.proof.passed)
    assert.equal(r.git('rev-parse', piece.landed + '^2'), r.git('rev-parse', piece.branch))
    assert.equal(r.read(join(m.integration.worktree, name)), name)
  }
})

test('diff counts untracked, modified, and deleted paths, and keeps both ends of long patches', t => {
  const r = repo(t, { files: { 'old': 'gone\n', 'edit': 'before\n', '.gitignore': 'ignored\n' } })
  const { id } = r.start()
  const { worktree } = r.add(id, 'patch')
  const name = `目录/a "quoted" 'file'.txt`
  r.write(join(worktree, name), 'x'.repeat(2000) + '\nend\n')
  r.write(join(worktree, 'edit'), 'after\n')
  r.write(join(worktree, 'ignored'), 'not included')
  unlinkSync(join(worktree, 'old'))
  const args = ['diff', id, 'patch']
  const { files, diff } = r.json(args)
  assert.deepEqual(files.map(f => [f.path, f.status, f.insertions, f.deletions]).sort(), [
    ['edit', 'M', 1, 1], ['old', 'D', 0, 1], [name, 'A', 2, 0],
  ])
  const stat = r.run([...args, '--stat']).stdout.trimEnd().split('\n')
  assert.equal(stat.length, 3)
  assert.ok(stat.some(line => line.includes(name) && line.includes('2') && line.includes('0')))
  const short = r.json([...args, '--max', '500']).diff
  assert.ok(short.startsWith(diff.slice(0, 200)))
  assert.ok(short.endsWith(diff.slice(-300)))
  assert.ok(short.length > 500 && short.length < diff.length)
  const out = join(r.tmp, '审查 patch.txt')
  assert.deepEqual(r.json([...args, '--out', out]), { files, diff, out })
  assert.equal(r.read(out), diff)
  const preview = join(r.tmp, 'short.txt')
  assert.equal(r.run([...args, '--max', '500', '--out', preview]).stdout.trim(), preview)
  assert.equal(r.read(preview), short)
})

test('check --restore repairs only violations, even for names that look like Git pathspecs', t => {
  const r = repo(t, {
    files: {
      'src/guard.txt': 'original\n', ':(glob)*.txt': 'literal\n', 'other.txt': 'other\n',
      'a[1].js': 'literal brackets', 'a1.js': 'ordinary',
    },
    config: { protect: ['src/guard.*'] },
  })
  const { id, dir } = r.start()
  const { worktree } = r.add(id, 'ui', ['src/**', 'test/**/a?.js', 'other.txt', 'a1.js', 'belay.json'])
  r.add(id, 'api', ['server/**'])
  // Older missions could assign overlapping globs before either piece added files.
  const existing = record(r, { dir })
  existing.pieces.ui.own.push('server/*.js')
  restoreRecord(r, { dir }, existing)
  const owned = ['src/components/button', 'test/a界.js', 'test/deep/ab.js', 'other.txt', 'a1.js']
  const created = ['test/deep/a12.js', "odd '目录'.md", 'server/another-piece.js']
  const modified = ['belay.json', ':(glob)*.txt', 'a[1].js']
  const violations = [...created, 'src/guard.txt', ...modified]
  for (const name of [...owned, ...created, ...modified]) {
    r.write(join(worktree, name), 'changed')
  }
  unlinkSync(join(worktree, 'src/guard.txt'))
  const check = ['check', id, 'ui']
  const { stdout, stderr } = r.run(check, { code: 2 })
  assert.match(stderr, /^belay: .*--restore.*\n$/)
  for (const name of violations) assert.ok((stdout + stderr).includes(name), name)
  r.run(['land', id, 'ui', '--unproven'], { code: 1 })
  const restored = r.run([...check, '--restore']).stdout
  for (const name of violations) assert.ok(restored.includes(name), name)
  for (const name of created) assert.equal(existsSync(join(worktree, name)), false)
  for (const name of owned) assert.equal(r.read(join(worktree, name)), 'changed')
  for (const name of ['src/guard.txt', ...modified]) {
    assert.equal(r.read(join(worktree, name)), r.read(name))
  }
  r.run(check)
})

test('the configured proof is pinned and --cmd can only append checks', t => {
  const commands = ['printf first', 'printf second']
  const r = repo(t, { config: { proof: commands } })
  const m = r.start()
  assert.deepEqual(record(r, m).proof, { commands, source: 'config' })
  r.run(['mission', 'proof', m.id, '--cmd', 'true'], { code: 1 })
  const p = r.add(m.id, 'check')
  const extra = ['printf third', 'printf fourth']
  const proof = r.json(['prove', m.id, p.name, ...extra.flatMap(cmd => ['--cmd', cmd])])
  assert.deepEqual(proof.results.map(check => check.tail), ['first', 'second', 'third', 'fourth'])
  const after = record(r, m)
  assert.deepEqual(after.proof.commands, commands)
  assert.deepEqual(after.pieces.check.proof.commands, [...commands, ...extra])
})

test('a missing proof must be discovered once and doing so invalidates any old results', t => {
  const r = repo(t)
  const m = r.start()
  const p = r.add(m.id, 'missing')
  for (const extra of [[], ['--cmd', 'true']]) {
    assert.match(r.run(['prove', m.id, p.name, ...extra], { code: 1 }).stderr, /belay mission proof/)
  }
  // Simulate results from a mission that predates pinned proofs.
  const old = record(r, m)
  const previous = { passed: true, commands: ['true'], tree: r.git('rev-parse', m.base + '^{tree}') }
  old.pieces.missing.proof = previous
  old.integration.proof = previous
  restoreRecord(r, m, old)
  const discover = ['mission', 'proof', m.id]
  const commands = ['echo discovered', 'test -f base.txt']
  r.run([...discover, '--cmd', commands[0], '--cmd', commands[1]])
  r.run([...discover, '--cmd', 'true'], { code: 1 })
  const after = record(r, m)
  assert.deepEqual(after.proof, { commands, source: 'discovered' })
  assert.equal(after.pieces.missing.proof, null)
  assert.equal(after.integration.proof, null)
  const result = r.json(['prove', m.id, p.name])
  assert.deepEqual(result.results.map(check => check.command), commands)
})

test('a passing result for the exact tree cannot skip a required command', t => {
  const r = repo(t, { config: { proof: ['true', 'test -f base.txt'] } })
  const m = r.start()
  const p = r.add(m.id, 'partial')
  r.write(join(p.worktree, 'base.txt'), 'changed')
  for (const name of [p.name, 'integration']) {
    r.run(['prove', m.id, name])
    const current = record(r, m)
    const target = name === 'integration' ? current.integration : current.pieces[name]
    target.proof.commands.pop()
    restoreRecord(r, m, current)
    if (name === 'integration') {
      r.run(['deliver', m.id], { code: 1 })
      assert.equal(r.read('base.txt'), 'base\n')
    } else {
      r.run(['land', m.id, p.name], { code: 1 })
      assert.equal(r.git('rev-parse', p.branch), m.base)
      r.run(['land', m.id, p.name, '--unproven'])
    }
  }
})

test('proof stops at failure, keeps full output on disk and stores a failed proof', t => {
  const r = repo(t)
  const m = r.start()
  const { worktree } = r.add(m.id, 'failed')
  r.write(join(worktree, 'added'), 'change')
  const args = ['prove', m.id, 'failed']
  const command = `exec 2>&1; printf 'start'; awk 'BEGIN {for (i=0;i<6500;i++) printf "x"}'; printf 'end'; exit 7`
  r.run(['mission', 'proof', m.id, '--cmd', command])
  const proof = r.json([...args, '--cmd', 'touch unexpected'], { code: 1 })
  assert.equal(proof.passed, false)
  assert.equal(proof.results.length, 1)
  const [result] = proof.results
  assert.equal(result.command, command)
  assert.equal(result.exitCode, 7)
  assert.equal(result.timedOut, false)
  assert.ok(result.ms >= 0)
  assert.equal(result.tail.length, 6000)
  assert.ok(result.tail.includes('end'))
  assert.ok(proofLogs(r, m).includes('start' + 'x'.repeat(6500)))
  assert.equal(existsSync(join(worktree, 'unexpected')), false)
  assert.equal(record(r, m).pieces.failed.proof.passed, false)
  r.run(['land', m.id, 'failed'], { code: 1 })
})

test('setup restores trackable files, names them and leaves ignored dependencies installed', t => {
  const setup = 'mkdir -p node_modules; echo installed > node_modules/lib; echo setup > setup-leftover; echo setup > file'
  const r = repo(t, {
    files: { '.gitignore': 'node_modules/\n', file: 'before' },
    config: { setup: [setup], proof: ['test -f node_modules/lib && test ! -e setup-leftover'] },
  })
  const m = r.start()
  const brief = join(r.tmp, 'brief')
  r.write(brief, 'Setup test')
  const added = r.run(['piece', 'add', m.id, 'build', '--vendor', 'claude', '--own', 'file', '--brief-file', brief])
  const piece = record(r, m).pieces.build
  for (const target of [m.integration, piece]) {
    assert.equal(r.read(join(target.worktree, 'file')), 'before')
    assert.equal(existsSync(join(target.worktree, 'setup-leftover')), false)
    assert.equal(r.read(join(target.worktree, 'node_modules/lib')), 'installed\n')
  }
  assert.match(added.stdout + added.stderr, /setup-leftover/)
  r.write(join(piece.worktree, 'file'), 'builder edit')
  r.run(['prove', m.id, 'build', '--setup'])
  r.run(['land', m.id, 'build'])
  assert.equal(r.read(join(m.integration.worktree, 'file')), 'builder edit')
})

test('proof runs once and restores the original tree after either success or failure', t => {
  const mutate = 'echo ran >> runs.cache; echo effect > leftover; echo changed > file; rm draft'
  const r = repo(t, {
    files: { '.gitignore': '*.cache\n', file: 'base' },
    config: { proof: [mutate] },
  })
  const m = r.start()
  const p = r.add(m.id, 'generate')
  r.write(join(p.worktree, 'file'), 'builder change')
  r.write(join(p.worktree, 'draft'), 'untracked work')
  for (const [attempt, code] of [1, 0].entries()) {
    const proof = r.json(['prove', m.id, p.name, '--cmd', `exit ${code}`], { code })
    assert.equal(proof.passed, code === 0)
    assert.equal(r.git('show', proof.tree + ':file'), 'builder change')
    assert.equal(r.git('show', proof.tree + ':draft'), 'untracked work')
    assert.equal(r.read(join(p.worktree, 'file')), 'builder change')
    assert.equal(r.read(join(p.worktree, 'draft')), 'untracked work')
    assert.equal(existsSync(join(p.worktree, 'leftover')), false)
    assert.equal(r.read(join(p.worktree, 'runs.cache')), 'ran\n'.repeat(attempt + 1))
    assert.equal(record(r, m).pieces.generate.proof.tree, proof.tree)
  }
  r.run(['land', m.id, p.name])
  assert.equal(r.read(join(m.integration.worktree, 'draft')), 'untracked work')
  assert.equal(existsSync(join(m.integration.worktree, 'leftover')), false)
})

test('proof cleanup keeps ignored dependencies even if the proof removes .gitignore', t => {
  const r = repo(t, { files: { '.gitignore': '*.cache\nvendor/\n' }, config: { proof: ['rm .gitignore'] } })
  const m = r.start()
  const p = r.add(m.id, 'dependencies')
  const cached = join(p.worktree, 'keep.cache')
  r.write(cached, 'already installed')
  r.write(join(p.worktree, 'vendor/.gitignore'), 'build/\n')
  r.run(['prove', m.id, p.name])
  assert.equal(r.read(cached), 'already installed')
  assert.equal(r.read(join(p.worktree, 'vendor/.gitignore')), 'build/\n')
  assert.equal(r.read(join(p.worktree, '.gitignore')), '*.cache\nvendor/\n')
})

test('proof cleanup removes new files hidden by temporary ignore rules', t => {
  const proof = ['echo leftover >> .gitignore; touch leftover']
  const r = repo(t, { files: { '.gitignore': '*.cache\n' }, config: { proof } })
  const m = r.start()
  const p = r.add(m.id, 'artifacts')
  r.run(['prove', m.id, p.name])
  assert.equal(existsSync(join(p.worktree, 'leftover')), false)
  assert.equal(r.read(join(p.worktree, '.gitignore')), '*.cache\n')
})

test('proof cleanup restores original attributes before reconstructing file contents', t => {
  const files = { '.gitattributes': 'file -text\n', file: 'original\r\n' }
  const proof = [`echo 'file text eol=lf' > .gitattributes; printf 'modified\\r\\n' > file`]
  const r = repo(t, { files, config: { proof } })
  const m = r.start()
  const p = r.add(m.id, 'attributes')
  r.run(['prove', m.id, p.name])
  for (const [path, content] of Object.entries(files)) assert.equal(r.read(join(p.worktree, path)), content)
})

test('setup cleanup restores the integration index after a setup command stages its changes', t => {
  const setup = ['echo installed > base.txt; git add -- base.txt']
  const r = repo(t, { config: { setup } })
  const m = r.start()
  const cwd = m.integration.worktree
  assert.equal(r.git('-C', cwd, 'show', ':base.txt'), 'base')
  assert.equal(r.read(join(cwd, 'base.txt')), 'base\n')
})

test('proof cleanup restores the builder’s staging area separately from unstaged edits', t => {
  const r = repo(t, { config: { proof: ['echo proof > base.txt; git add -- base.txt'] } })
  const m = r.start()
  const p = r.add(m.id, 'index')
  const file = join(p.worktree, 'base.txt')
  r.write(file, 'staged by builder')
  r.git('-C', p.worktree, 'add', '--', 'base.txt')
  r.write(file, 'unstaged by builder')
  const { tree } = r.json(['prove', m.id, p.name])
  assert.equal(r.git('show', tree + ':base.txt'), 'unstaged by builder')
  assert.equal(r.read(file), 'unstaged by builder')
  assert.equal(r.git('-C', p.worktree, 'show', ':base.txt'), 'staged by builder')
})

test('failed setup is recorded and cleaned up without discarding the new piece', t => {
  const setup = 'case "$PWD" in */broken) echo changed > file; touch debris; exit 8;; esac'
  const r = repo(t, { files: { file: 'original' }, config: { setup: [setup] } })
  const m = r.start()
  const brief = join(r.tmp, 'brief')
  r.write(brief, 'Preserve me')
  const result = r.run(['piece', 'add', m.id, 'broken', '--vendor', 'claude', '--own', 'file',
    '--brief-file', brief], { code: 1 })
  assert.match(result.stderr, /setup/i)
  const p = record(r, m).pieces.broken
  assert.equal(r.read(join(m.dir, 'briefs/broken.md')), 'Preserve me')
  assert.equal(r.read(join(p.worktree, 'file')), 'original')
  assert.equal(existsSync(join(p.worktree, 'debris')), false)
  assert.ok(p.setup?.failed || p.setup?.passed === false)
})

test('slow piece setup releases mission locks so another piece can prove before it finishes', async t => {
  const setup = `case "$PWD" in */slow)
    touch "$TMPDIR/started"
    while test ! -e "$TMPDIR/release"; do sleep 0.05; done
  esac`
  const r = repo(t, { config: { setup: [setup], proof: ['true'], proofSeconds: 15 } })
  const m = r.start()
  const fast = r.add(m.id, 'fast', ['one'])
  const slow = r.asyncRun(['piece', 'add', m.id, 'slow', '--vendor', 'claude', '--own', 'two',
    '--brief-file', fast.brief])
  const marker = join(r.tmp, 'started')
  let proof
  try {
    for (let i = 0; i < 250 && !existsSync(marker); i++) await delay(20)
    assert.ok(existsSync(marker))
    assert.ok(record(r, m).pieces.slow)
    proof = r.asyncRun(['prove', m.id, 'fast'])
    const completed = await Promise.race([proof, delay(5000, null, { ref: false })])
    assert.ok(completed, 'proof was blocked waiting for unrelated setup')
    assert.ok(record(r, m).pieces.fast.proof.passed)
  } finally {
    r.write(join(r.tmp, 'release'), '')
    await Promise.all([slow, proof])
  }
})

test('proof timeout restores files and also stops a background child', async t => {
  const command = 'touch timeout-debris; (sleep 2; touch survived) & wait'
  const r = repo(t, { config: { proofSeconds: 1, proof: [command] } })
  const { id } = r.start()
  const { worktree } = r.add(id, 'timeout')
  const proof = r.json(['prove', id, 'timeout'], { code: 1 })
  assert.equal(proof.passed, false)
  assert.equal(proof.results[0].timedOut, true)
  assert.equal(existsSync(join(worktree, 'timeout-debris')), false)
  await delay(1250)
  assert.equal(existsSync(join(worktree, 'survived')), false)
})

test('piece drop saves a recoverable commit, removes the branch and releases ownership', t => {
  const r = repo(t)
  const m = r.start()
  const p = r.add(m.id, 'discard')
  const added = `目录/a[1] "draft".js`
  r.write(join(p.worktree, added), 'untracked work')
  r.write(join(p.worktree, 'base.txt'), 'edited')
  const { ref } = r.json(['piece', 'drop', m.id, p.name])
  assert.equal(ref, `refs/belay/dropped/${m.id}/${p.name}`)
  assert.equal(r.git('rev-parse', ref + '^'), m.base)
  assert.equal(r.git('show', ref + ':' + added), 'untracked work')
  assert.equal(r.git('show', ref + ':base.txt'), 'edited')
  assert.equal(r.git('branch', '--list', p.branch), '')
  assert.equal(existsSync(p.worktree), false)
  assert.equal(record(r, m).pieces.discard.dropped, ref)
  const next = r.add(m.id, 'replacement')
  r.write(join(next.worktree, 'base.txt'), 'replacement')
  r.run(['land', m.id, next.name, '--unproven'])
  r.run(['piece', 'drop', m.id, next.name], { code: 1 })
  assert.ok(existsSync(next.worktree))
  assert.equal(r.git('show', ref + ':base.txt'), 'edited')
})

test('drop and clean preserve work inside a populated submodule even when its gitlink did not move', t => {
  const r = repo(t)
  const dep = join(r.root, 'dep')
  r.git('init', '-q', dep)
  r.write(join(dep, 'lib.js'), 'original')
  r.git('-C', dep, 'add', '--', 'lib.js')
  r.git('-C', dep, 'commit', '-qm', 'Library')
  r.write('.gitmodules', '[submodule "dep"]\n  path = dep\n  url = ../dep\n')
  r.git('add', '--', '.gitmodules')
  r.git('update-index', '--add', '--cacheinfo', '160000', r.git('-C', dep, 'rev-parse', 'HEAD'), 'dep')
  r.git('commit', '-qm', 'Track dependency')
  const m = r.start()
  const first = r.add(m.id, 'first', ['src/**'])
  const p = r.add(m.id, 'nested', ['dep/**'])
  // Copy the local checkout without invoking any Git transport.
  cpSync(dep, join(p.worktree, 'dep'), { recursive: true })
  const file = join(p.worktree, 'dep/lib.js')
  r.write(file, 'unsaved')
  assert.deepEqual(r.json(['diff', m.id, p.name]).files, [])
  for (const args of [['piece', 'drop', m.id, p.name], ['clean', m.id]]) {
    r.run(args, { code: 1 })
    assert.equal(r.read(file), 'unsaved')
    assert.ok(existsSync(first.worktree))
    assert.ok(existsSync(m.integration.worktree))
  }
})

test('land refuses wrong branches, a moved integration head and dirty integration without moving any ref', t => {
  const r = repo(t)
  const m = r.start()
  const p = r.add(m.id, 'patch')
  r.write(join(p.worktree, 'new'), 'work')
  const land = ['land', m.id, p.name, '--unproven']
  const refs = () => r.git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/')
  function refused() {
    const before = refs()
    const { stderr } = r.run(land, { code: 1 })
    assert.match(stderr, /branch|worktree|moved|integration|changes|expected/i)
    assert.equal(refs(), before)
    assert.equal(r.read(join(p.worktree, 'new')), 'work')
    assert.equal(record(r, m).integration.head, m.base)
  }
  for (const target of [p, m.integration]) {
    const git = (...args) => r.git('-C', target.worktree, ...args)
    git('switch', '-q', '-c', 'unexpected-' + target.branch.split('/').at(-1))
    refused()
    git('switch', '-q', target.branch)
  }
  r.git('-C', m.integration.worktree, 'commit', '--allow-empty', '-qm', 'moved independently')
  refused()
  r.git('-C', m.integration.worktree, 'reset', '--soft', m.base)
  const local = join(m.integration.worktree, 'local')
  r.write(local, 'untracked')
  refused()
  assert.equal(r.read(local), 'untracked')
  r.git('-C', m.integration.worktree, 'add', '--', 'local')
  unlinkSync(local)
  refused()
  assert.equal(r.git('-C', m.integration.worktree, 'show', ':local'), 'untracked')
})

test('land refuses a new gitlink even with --unproven', t => {
  const r = repo(t)
  const m = r.start()
  const p = r.add(m.id, 'nested')
  const sub = join(p.worktree, 'sub repo')
  r.git('init', '-q', '-b', 'main', sub)
  r.git('-C', sub, 'commit', '--allow-empty', '-qm', 'submodule commit')
  const { stderr } = r.run(['land', m.id, p.name, '--unproven'], { code: 1 })
  assert.match(stderr, /gitlink|submodule/i)
  assert.equal(r.git('rev-parse', p.branch), m.base)
  assert.equal(r.git('rev-parse', m.integration.branch), m.base)
})

test('land rejects missing and stale proofs, commits the proved tree and invalidates integration proof', t => {
  const r = repo(t, { config: { proof: ['echo ok'] } })
  const m = r.start()
  const piece = r.add(m.id, 'fix')
  const path = join(piece.worktree, 'base.txt')
  r.write(path, 'stage this\n')
  r.git('-C', piece.worktree, 'add', '--', 'base.txt')
  r.write(path, 'prove this\n')
  const land = ['land', m.id, 'fix']
  r.run(land, { code: 1 })
  const { tree } = r.json(['prove', m.id, 'fix'])
  assert.equal(r.git('show', tree + ':base.txt'), 'prove this')
  assert.equal(r.git('-C', piece.worktree, 'show', ':base.txt'), 'stage this')
  assert.match(r.run(['status']).stdout, /fix.*passed/)
  r.write(path, 'another edit\n')
  assert.match(r.run(['status', m.id]).stdout, /fix.*stale/)
  assert.match(r.run(land, { code: 1 }).stderr, /changed since it was proved: run belay prove again/)
  assert.equal(r.git('rev-parse', piece.branch), m.base)
  r.write(path, 'prove this\n')
  r.run(['prove', m.id, 'integration'])
  r.run(land)
  assert.equal(r.git('rev-parse', piece.branch + '^{tree}'), tree)
  assert.equal(r.git('rev-parse', piece.branch + '^'), m.base)
  assert.equal(r.git('rev-parse', m.integration.branch + '^2'), r.git('rev-parse', piece.branch))
  assert.equal(r.git('log', '-1', '--format=%B', piece.branch),
    `Build fix\n\nBelay piece fix (claude), mission ${m.id}.\nProof passed: echo ok`)
  const after = record(r, m)
  assert.deepEqual(after.integration.proof, { ...after.pieces.fix.proof, from: 'fix' })
  assert.equal(after.pieces.fix.landed, r.git('rev-parse', m.integration.branch))
  const followup = r.add(m.id, 'followup', ['base.txt'], 'claude', ['--from', 'integration'])
  assert.equal(r.read(join(followup.worktree, 'base.txt')), 'prove this\n')
  assert.deepEqual(r.json(['diff', m.id, 'followup']).files, [])
})

test('a Git replacement ref cannot substitute another tree after proof', t => {
  const r = repo(t, { config: { proof: ['true'] } })
  const m = r.start()
  const piece = r.add(m.id, 'fix')
  const file = join(piece.worktree, 'base.txt')
  r.write(file, 'substituted')
  r.git('-C', piece.worktree, 'add', '--', 'base.txt')
  const replacement = r.git('-C', piece.worktree, 'write-tree')
  r.git('-C', piece.worktree, 'reset', '-q')
  r.write(file, 'approved')
  const { tree } = r.json(['prove', m.id, piece.name])
  r.git('replace', tree, replacement)
  r.run(['land', m.id, piece.name])
  assert.equal(r.git('--no-replace-objects', 'rev-parse', piece.branch + '^{tree}'), tree)
  assert.equal(r.git('--no-replace-objects', 'show', m.integration.branch + ':base.txt'), 'approved')
  assert.equal(r.read(join(m.integration.worktree, 'base.txt')), 'approved')
})

test('land can retry after a transient Git index lock blocks the merge', t => {
  const r = repo(t)
  const m = r.start()
  const p = r.add(m.id, 'retry')
  r.write(join(p.worktree, 'feature'), 'work')
  const cwd = m.integration.worktree
  const lock = r.git('-C', cwd, 'rev-parse', '--path-format=absolute', '--git-path', 'index.lock')
  const land = ['land', m.id, p.name, '--unproven']
  r.write(lock, 'another process')
  r.run(land, { code: 1 })
  assert.equal(r.read(lock), 'another process')
  assert.equal(r.git('rev-parse', m.integration.branch), m.base)
  assert.equal(record(r, m).pieces.retry.head, r.git('rev-parse', p.branch))
  unlinkSync(lock)
  r.run(land)
  assert.equal(r.read(join(cwd, 'feature')), 'work')
  assert.equal(record(r, m).pieces.retry.landed, r.git('rev-parse', m.integration.branch))
})

test('land aborts a merge conflict and leaves the integration branch and folder intact', t => {
  const filename = "目录/'two words'.md"
  const r = repo(t, { files: { [filename]: 'base\n' } })
  const m = r.start()
  const first = r.add(m.id, 'first')
  r.write(join(first.worktree, filename), 'first\n')
  r.run(['land', m.id, 'first', '--unproven', '--message', 'First edit'])
  const message = r.git('log', '-1', '--format=%B', first.branch)
  assert.match(message, /^First edit\n\n/)
  assert.match(message, /Unverified: no proof was run\.$/)
  const head = r.git('rev-parse', m.integration.branch)
  const second = r.add(m.id, 'second')
  r.write(join(second.worktree, filename), 'second\n')
  const { stdout, stderr } = r.run(['land', m.id, 'second', '--unproven'], { code: 2 })
  assert.ok((stdout + stderr).includes(filename))
  assert.match(stderr, /ownership/i)
  assert.match(stderr, /(?:do not|don't).*integration/i)
  assert.equal(r.git('rev-parse', m.integration.branch), head)
  assert.equal(r.read(join(m.integration.worktree, filename)), 'first\n')
  assert.equal(r.git('-C', m.integration.worktree, 'status', '--porcelain'), '')
  assert.ok(!record(r, m).pieces.second.landed)
})

test('literal ownership includes future descendants but disjoint same-level extensions are allowed', t => {
  const r = repo(t)
  const m = r.start()
  const first = r.add(m.id, 'types', ['src/*.ts', 'other'])
  r.add(m.id, 'css', ['src/style.css'])
  const add = ['piece', 'add', m.id, 'js', '--vendor', 'claude', '--brief-file', first.brief]
  assert.match(r.run([...add, '--own', '**/*.js'], { code: 1 }).stderr, /types/)
})

test('drop and clean allow ignored dependencies and keep them out of saved work', t => {
  const r = repo(t, { files: { '.gitignore': 'node_modules/\n' } })
  const m = r.start()
  const p = r.add(m.id, 'discard', ['src'])
  const other = r.add(m.id, 'empty', ['test'])
  for (const target of [p, other, m.integration]) {
    r.write(join(target.worktree, 'node_modules/sample/index.js'), 'dependency')
  }
  const { ref } = r.json(['piece', 'drop', m.id, p.name])
  assert.equal(r.git('rev-parse', ref + '^{tree}'), r.git('rev-parse', m.base + '^{tree}'))
  r.run(['clean', m.id])
  for (const target of [p, other, m.integration]) assert.equal(existsSync(target.worktree), false)
})

test('drop will not force away a staged-only version outside the snapshot', t => {
  const r = repo(t, { files: { '.gitignore': '*.tmp\n', file: 'base' } })
  const m = r.start()
  const p = r.add(m.id, 'valuable')
  const drop = ['piece', 'drop', m.id, p.name]
  r.run([...drop, '--force'], { code: 1 })
  const file = join(p.worktree, 'file')
  r.write(file, 'staged only')
  r.git('-C', p.worktree, 'add', '--', 'file')
  r.write(file, 'later edits')
  r.run(drop, { code: 1 })
  assert.equal(r.git('-C', p.worktree, 'show', ':file'), 'staged only')
  assert.equal(r.read(file), 'later edits')
})

for (const operation of ['land', 'drop']) {
  test(`${operation} folds builder commits and later edits into the piece snapshot`, t => {
    const r = repo(t, { config: { proof: ['test -f committed'] } })
    const m = r.start()
    const p = r.add(m.id, 'builder')
    r.write(join(p.worktree, 'committed'), 'builder work')
    r.git('-C', p.worktree, 'add', '--', 'committed')
    r.git('-C', p.worktree, 'commit', '-qm', 'builder commit')
    r.write(join(p.worktree, 'base.txt'), 'later edit')
    const { tree } = r.json(['prove', m.id, p.name])
    let ref
    if (operation === 'land') {
      r.run(['land', m.id, p.name])
      ref = p.branch
      assert.equal(r.git('rev-parse', m.integration.branch + '^2'), r.git('rev-parse', ref))
    } else {
      ref = r.json(['piece', 'drop', m.id, p.name]).ref
    }
    assert.equal(r.git('rev-parse', ref + '^'), m.base)
    assert.equal(r.git('rev-parse', ref + '^{tree}'), tree)
    assert.equal(r.git('show', ref + ':committed'), 'builder work')
    assert.equal(r.git('show', ref + ':base.txt'), 'later edit')
  })
}

test('a proof carries over to integration only while it is the same tree with the same ignored files', t => {
  const r = repo(t, { config: { proof: ['echo run >> "$PROOF_RUNS"'] } })
  r.write('.gitignore', 'local\n')
  r.git('add', '--', '.gitignore')
  r.git('commit', '-qm', 'ignore')
  const m = r.start()
  const [one, two, three] = ['one', 'two', 'three'].map(name => r.add(m.id, name, [name]))
  for (const piece of [one, two, three]) r.write(join(piece.worktree, piece.name), 'ready')
  const env = { PROOF_RUNS: join(r.root, '..', m.id + '-runs') }
  const proved = piece => {
    r.run(['prove', m.id, piece.name], { env })
    return r.json(['land', m.id, piece.name]).proved
  }
  assert.equal(proved(one), true)
  assert.equal(r.json(['deliver', m.id, '--dry-run']).conflicts.length, 0)
  // Together with the first piece this is a tree nobody has proved.
  assert.equal(proved(two), false)
  assert.match(r.run(['deliver', m.id], { code: 1 }).stderr, /prove/)

  const other = r.start()
  const alone = r.add(other.id, 'alone', ['alone'])
  r.write(join(alone.worktree, 'alone'), 'ready')
  r.write(join(alone.worktree, 'local'), 'only the builder has this')
  r.run(['prove', other.id, 'alone'], { env })
  assert.equal(r.json(['land', other.id, 'alone']).proved, false)
})

test('land adopts an interrupted merge without creating another commit', t => {
  const r = repo(t, { config: { proof: ['true'] } })
  const m = r.start()
  const p = r.add(m.id, 'interrupted')
  r.write(join(p.worktree, 'feature'), 'ready')
  r.run(['prove', m.id, p.name])
  r.run(['prove', m.id, 'integration'])
  const checkpoint = record(r, m)
  const land = ['land', m.id, p.name]
  r.run(land)
  const merge = r.git('rev-parse', m.integration.branch)
  const commit = r.git('rev-parse', p.branch)
  checkpoint.pieces.interrupted.head = commit
  restoreRecord(r, m, checkpoint)
  r.run(land)
  const recovered = record(r, m)
  assert.equal(r.git('rev-parse', m.integration.branch), merge)
  assert.equal(r.git('rev-parse', p.branch), commit)
  assert.equal(recovered.pieces.interrupted.landed, merge)
  assert.equal(recovered.integration.head, merge)
  // Nothing else had landed, so the recovered merge is the tree the piece was proved on.
  assert.deepEqual(recovered.integration.proof, { ...recovered.pieces.interrupted.proof, from: p.name })
})

test('land refuses to adopt a merge with the expected parents but a different tree', t => {
  const r = repo(t, { config: { proof: ['true'] } })
  const m = r.start()
  const p = r.add(m.id, 'unmerged')
  r.write(join(p.worktree, 'feature'), 'proved work')
  r.run(['prove', m.id, p.name])
  const checkpoint = record(r, m)
  const land = ['land', m.id, p.name]
  r.run(land)
  const commit = r.git('rev-parse', p.branch)
  checkpoint.pieces.unmerged.head = commit
  restoreRecord(r, m, checkpoint)
  // A merge with the right parents can still discard the entire piece.
  const unrelated = r.git('commit-tree', m.base + '^{tree}', '-p', m.base, '-p', commit, '-m', 'Discard changes')
  r.git('-C', m.integration.worktree, 'reset', '--hard', unrelated)
  r.run(land, { code: 1 })
  assert.equal(r.git('rev-parse', m.integration.branch), unrelated)
  assert.equal(r.git('rev-parse', p.branch), commit)
  assert.ok(!record(r, m).pieces.unmerged.landed)
})

test('diff --out refreshes only its own unchanged files inside the mission', t => {
  const r = repo(t)
  const m = r.start()
  const p = r.add(m.id, 'patch')
  const args = ['diff', m.id, p.name, '--out']
  const path = join(m.dir, 'reviews/patch.diff')
  const file = join(p.worktree, 'base.txt')
  r.write(file, 'first')
  r.run([...args, path])
  assert.match(r.read(path), /first/)
  r.write(file, 'second')
  r.run([...args, path])
  assert.match(r.read(path), /second/)
  const outside = join(r.tmp, 'outside.patch')
  r.run([...args, outside])
  r.write(path, 'edited by user')
  for (const protectedFile of [path, outside, join(m.dir, 'ask.md')]) {
    const before = r.read(protectedFile)
    r.run([...args, protectedFile], { code: 1 })
    assert.equal(r.read(protectedFile), before)
  }
})

test('diff --out cannot overwrite a user file or recreate a tracked deletion', t => {
  const r = repo(t)
  const m = r.start()
  const p = r.add(m.id, 'out')
  r.write(join(p.worktree, 'file'), 'new')
  const args = ['diff', m.id, p.name, '--out']
  r.run([...args, 'base.txt'], { code: 1 })
  assert.equal(r.read('base.txt'), 'base\n')
  unlinkSync(join(r.root, 'base.txt'))
  r.run([...args, 'base.txt'], { code: 1 })
  assert.equal(existsSync(join(r.root, 'base.txt')), false)
  const metadata = join(r.root, '.git/invalid')
  r.run([...args, metadata], { code: 1 })
  assert.equal(existsSync(metadata), false)
})
