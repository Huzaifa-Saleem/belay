import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, renameSync, symlinkSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { repo, shim } from './repo.mjs'

test('shim resolves a chain of relative and absolute symlinks outside the checkout', t => {
  const r = repo(t)
  symlinkSync(shim, join(r.tmp, 'first link'))
  symlinkSync('../first link', join(r.root, 'tool'))
  const version = r.run(['--version']).stdout
  assert.match(version, /^belay [\d.]+ \(plugin helper\)\n$/)
  assert.equal(execFileSync('./tool', ['--version'], { cwd: r.root, env: r.env, encoding: 'utf8' }), version)
  assert.equal(r.json(['--version']), version.trim())
})

test('hooks skip nonrequests, workers and disabled sessions, and render runtime templates', t => {
  const r = repo(t, { config: { size: 'large', proof: ['first', 'echo $&'] } })
  const hook = (name, data) => r.run([name], {
    input: typeof data === 'string' ? data : JSON.stringify(data),
  }).stdout
  for (const prompt of [undefined, '', '  ', '/help', '!echo', 'Do this [Belay worker] please',
    '<task-notification>\n<status>completed</status>', '[SYSTEM NOTIFICATION - NOT USER INPUT]\nA job finished.']) {
    assert.equal(hook('route', { prompt }), '')
  }
  assert.equal(hook('route', '{'), '')
  assert.equal(hook('session-start', { agent_type: 'developer' }), '')
  const route = hook('route', { prompt: 'go' })
  assert.equal(JSON.parse(r.run(['--json', 'route'], { input: '{"prompt":"go"}' }).stdout), route)
  assert.match(route, /Swarm size: large\. Proof: first && echo \$&\. Codex: available\. Repository: yes/)
  assert.match(route, /Call the person "boss"/)
  assert.match(route, /\*\*Done\*\*.*\*\*Left\*\*/)
  // Every prompt pays for this text, so what a session needs only once belongs in the primer.
  assert.ok(route.split(/\s+/).length < 200)
  for (const agent_type of ['', undefined]) {
    const primer = hook('session-start', { agent_type })
    assert.ok(primer.includes(shim))
    assert.match(primer, /Call the person "boss"/)
    assert.doesNotMatch(primer, /\{\{/)
  }
  r.run(['off'])
  assert.equal(hook('route', { prompt: 'go' }), '')
  assert.equal(hook('session-start', {}), '')
  r.run(['size', 'small'])
  assert.equal(r.json(['state']).enabled, false)
  r.run(['on'])
  assert.match(hook('route', { prompt: 'go' }), /Swarm size: small/)
  assert.match(r.git('check-ignore', '.belay/state.json'), /state.json/)
  r.write('belay.json', 'oops')
  assert.equal(hook('route', { prompt: 'go' }), '')
  assert.equal(hook('session-start', {}), '')
})

test('doctor and state distinguish absent Codex, absent Git history and invalid settings', t => {
  const r = repo(t)
  const env = { PATH: r.gitOnly }
  const state = r.json(['state'], { cwd: r.tmp, env })
  assert.equal(state.repo, null)
  assert.equal(state.trusted, true)
  assert.equal(state.mission, null)
  assert.equal(state.enabled, true)
  assert.equal(state.size, 'medium')
  assert.equal(state.codex.found, false)
  for (const hook of ['route', 'session-start']) {
    assert.equal(r.run([hook], { env, cwd: r.tmp, input: '{"prompt":"go"}' }).stdout, '')
  }
  assert.match(r.run(['doctor'], { env }).stdout, /warn.*codex/i)
  assert.match(r.run(['doctor']).stdout, /warn.*proof/i)
  const empty = join(r.tmp, 'new')
  mkdirSync(empty)
  r.git('init', '-q', empty)
  for (const hook of ['route', 'session-start']) {
    const result = r.run([hook], { cwd: empty, input: '{"prompt":"hello"}' })
    assert.match(result.stdout, /yes, but no commits yet/)
    assert.match(result.stdout, /mission in progress: none/i)
  }
  for (const args of [['doctor'], ['mission', 'start', '--title', 'test']]) {
    const { stderr } = r.run(args, { cwd: empty, code: 1 })
    assert.match(stderr, /^belay: .*commit.*\n$/i)
  }
  for (const [key, value] of [['proof', [3]], ['size', 'big'], ['setup', {}], ['protect', 'x'],
    ['codex.maxParallel', 0], ['codex.model', false], ['proofSeconds', -1], ['worktrees', 42]]) {
    const config = key.startsWith('codex.') ? { codex: { [key.slice(6)]: value } } : { [key]: value }
    r.write('belay.json', JSON.stringify(config))
    assert.ok(r.run(['doctor'], { code: 1 }).stderr.includes(key))
  }
  r.write('belay.json', 'not json')
  assert.match(r.run(['state'], { code: 1 }).stderr, /belay.json/)
})

test('rejects unsafe paths and reserved names without creating branches', t => {
  const r = repo(t)
  const { id } = r.start()
  for (const name of ['../escape', 'integration', 'A', '--force', 'bad/name']) {
    const { stderr } = r.run(['piece', 'add', id, name, '--vendor', 'claude',
      '--brief-file', 'base.txt', '--own', 'a'], { code: 1 })
    assert.match(stderr, /^belay: .+\n$/)
  }
  r.run(['clean', '../../..', '--force'], { code: 1 })
  assert.equal(r.git('branch', '--format=%(refname:short)', '--list', 'belay/*'), 'belay/' + id + '/integration')
})

test('mission list and status pick the latest mission and count landed pieces', t => {
  const r = repo(t)
  const first = r.start('One')
  const second = r.start('Two')
  const piece = r.add(second.id, 'part')
  r.write(join(piece.worktree, 'new'), 'work')
  r.run(['land', second.id, piece.name, '--unproven'])
  assert.equal(r.json(['status']).id, second.id)
  assert.deepEqual(r.json(['mission', 'list']), [
    { id: second.id, title: 'Two', pieces: 1, landed: 1, state: 'active' },
    { id: first.id, title: 'One', pieces: 0, landed: 0, state: 'active' },
  ])
})

test('tracked helper metadata and a symlink in place of a lock are never overwritten', t => {
  const r = repo(t)
  const m = r.start()
  const outside = join(r.root, 'mine')
  const path = join(outside, '2147483647.123456789abcdef0')
  r.write(path, 'keep')
  symlinkSync(outside, join(m.dir, 'trap.busy'))
  r.run(['clean', m.id], { code: 1 })
  assert.equal(r.read(path), 'keep')
  const state = '.belay/state.json'
  const text = '{"enabled":true}'
  r.write(state, text)
  r.git('add', '-f', '--', state)
  r.run(['off'], { code: 1 })
  assert.equal(r.read(state), text)
})

test('trust is explicit, local to this clone and invalidated by either command list', t => {
  const setup = ['touch "$TMPDIR/ran-setup"']
  const proof = ['echo pinned']
  const r = repo(t, { config: { setup, proof }, trust: false })
  const trust = join(r.root, '.git/belay-trust.json')
  const list = ['trust', '--show']
  assert.deepEqual(r.json(list), { trusted: false, setup, proof })
  assert.equal(r.json(['state']).trusted, false)
  const denied = r.run(['mission', 'start', '--title', 'Test'], { code: 4 })
  assert.match(denied.stderr, /^belay: .*trust.*\n$/i)
  assert.match(denied.stdout, /ran-setup/)
  assert.match(denied.stdout, /echo pinned/)
  assert.equal(existsSync(trust), false)
  assert.equal(existsSync(join(r.tmp, 'ran-setup')), false)
  r.run(['trust'])
  assert.doesNotMatch(r.read(trust), /pinned|ran-setup/)
  assert.equal(r.json(list).trusted, true)
  const m = r.start()
  assert.ok(existsSync(join(r.tmp, 'ran-setup')))
  assert.equal(r.json(list, { cwd: m.integration.worktree }).trusted, true)
  r.write('belay.json', JSON.stringify({ setup, proof: ['echo changed'] }))
  assert.equal(r.json(['state']).trusted, false)
  const args = ['piece', 'add', m.id, 'edit', '--vendor', 'claude', '--own', '**', '--brief-file', 'base.txt']
  assert.match(r.run(args, { code: 4 }).stdout, /echo changed/)
  r.run(['trust'])
  r.run(args)
  r.write('belay.json', JSON.stringify({ setup: ['echo new-setup'], proof: ['echo changed'] }))
  const refused = r.json(['prove', m.id, 'edit'], { code: 4 })
  assert.equal(refused.trusted, false)
  assert.deepEqual(refused.setup, ['echo new-setup'])
  r.run(['trust'])
  const { results } = r.json(['prove', m.id, 'edit', '--setup', '--cmd', 'echo extra'])
  assert.deepEqual(results.map(r => r.command), ['echo pinned', 'echo extra'])
  assert.equal(results[0].tail, 'pinned\n')
})

test('active mission counts, branch and abandonment are reflected in state and both hooks', t => {
  const r = repo(t)
  assert.equal(r.json(['state']).trusted, true)
  const prior = r.start('Prior')
  assert.equal(JSON.parse(r.read(join(prior.dir, 'mission.json'))).branch, 'main')
  r.git('switch', '-q', '--detach')
  const m = r.start('In progress')
  const record = () => JSON.parse(r.read(join(m.dir, 'mission.json')))
  assert.equal(record().branch, null)
  r.run(['mission', 'proof', m.id, '--cmd', 'true'])
  for (const name of ['landed', 'proved', 'building', 'dropped']) r.add(m.id, name, [name])
  r.write(join(record().pieces.landed.worktree, 'landed'), 'ready')
  r.run(['land', m.id, 'landed', '--unproven'])
  r.run(['prove', m.id, 'proved'])
  r.run(['piece', 'drop', m.id, 'dropped'])
  assert.deepEqual(r.json(['state']).mission, {
    id: m.id, title: 'In progress', pieces: { building: 1, proved: 1, landed: 1 },
  })
  for (const hook of ['route', 'session-start']) {
    const out = r.run([hook], { input: '{"prompt":"resume"}' }).stdout
    assert.ok(out.includes(m.id + ' "In progress": 3 pieces, 1 still building, 1 proved, 1 landed'))
  }
  r.run(['mission', 'abandon', m.id])
  assert.equal(record().state, 'abandoned')
  assert.equal(r.json(['state']).mission.id, prior.id)
  assert.ok(existsSync(m.integration.worktree))
  r.run(['land', m.id, 'proved', '--unproven'], { code: 1 })
  r.run(['deliver', m.id, '--unproven'], { code: 1 })
  r.run(['mission', 'abandon', prior.id])
  assert.equal(r.json(['state']).mission, null)
})

test('doctor distinguishes ignored-only protection from mixed and future globs', t => {
  const r = repo(t, { files: { '.gitignore': '*.env\n', 'mixed/tracked': 'ok' },
    config: { protect: ['private/**', 'mixed/**', 'future/**'] } })
  r.write('private/token.env', 'private')
  r.write('mixed/other.env', 'mixed')
  const { warnings } = r.json(['doctor'])
  assert.ok(warnings.some(w => w.includes('private/**') && w.includes('ignored')))
  assert.ok(warnings.every(w => !w.includes('mixed/**') && !w.includes('future/**')))
})

test('operation lock spans integration proof, record updates reclaim dead owners', async t => {
  const r = repo(t)
  const m = r.start()
  const op = join(m.dir, 'operation.lock')
  const record = join(m.dir, 'mission.lock')
  const marker = join(r.tmp, 'proof-started')
  const release = join(r.tmp, 'release')
  for (const file of [op, record]) r.write(file, JSON.stringify({ pid: 2147483647, command: 'gone' }))
  const cmd = 'touch "$TMPDIR/proof-started"; while [ ! -e "$TMPDIR/release" ]; do sleep .05; done'
  r.run(['mission', 'proof', m.id, '--cmd', cmd])
  const proof = r.asyncRun(['prove', m.id, 'integration'])
  for (let i = 0; i < 250 && !existsSync(marker); i++) await delay(20)
  try {
    assert.ok(existsSync(marker))
    const owner = JSON.parse(r.read(op))
    assert.ok(owner.pid > 0)
    assert.match(owner.command, /prove/)
    assert.equal(existsSync(record), false)
    const abandon = r.asyncRun(['mission', 'abandon', m.id])
    await delay(250)
    assert.equal(JSON.parse(r.read(join(m.dir, 'mission.json'))).state, 'active')
    r.write(release, '')
    await Promise.all([proof, abandon])
    assert.equal(JSON.parse(r.read(join(m.dir, 'mission.json'))).state, 'abandoned')
    assert.equal(existsSync(op), false)
  } finally {
    r.write(release, '')
    await proof
  }
})

test('a piece proof blocks clean while it is running', async t => {
  const r = repo(t)
  const m = r.start()
  const p = r.add(m.id, 'active')
  r.run(['mission', 'proof', m.id, '--cmd', 'touch "$TMPDIR/started"; while [ ! -e "$TMPDIR/done" ]; do sleep .05; done'])
  const proof = r.asyncRun(['prove', m.id, p.name])
  for (let i = 0; i < 250 && !existsSync(join(r.tmp, 'started')); i++) await delay(20)
  try {
    assert.ok(existsSync(join(r.tmp, 'started')))
    r.run(['clean', m.id, '--force'], { code: 1 })
    assert.ok(existsSync(p.worktree))
  } finally {
    r.write(join(r.tmp, 'done'), '')
    await proof
  }
  r.run(['clean', m.id])
})

test('altering a pinned config or discovered proof cannot run unapproved commands', t => {
  const r = repo(t)
  for (const proof of [[], ['echo original']]) {
    r.write('belay.json', JSON.stringify({ proof }))
    r.run(['trust'])
    const m = r.start()
    const piece = r.add(m.id, 'pin')
    if (!proof.length) r.run(['mission', 'proof', m.id, '--cmd', 'echo original'])
    const file = join(m.dir, 'mission.json')
    const record = JSON.parse(r.read(file))
    record.proof.commands = ['touch "$TMPDIR/wrong-command"']
    r.write(file, JSON.stringify(record))
    r.write('.git/belay/' + m.id + '.json', JSON.stringify(record))
    const denied = r.run(['prove', m.id, piece.name], { code: 4 })
    assert.match(denied.stderr, /pin|trust/i)
    assert.match(denied.stdout, /wrong-command/)
    assert.equal(existsSync(join(r.tmp, 'wrong-command')), false)
  }
  r.write('belay.json', '{}')
  r.run(['trust'])
  r.write('belay.json', JSON.stringify({ proof: ['echo original'] }))
  assert.equal(r.json(['trust', '--show']).trusted, false)
})

test('custom internal worktrees stay out of later snapshots without hiding adjacent files', t => {
  const r = repo(t, { config: { worktrees: 'custom trees' },
    files: { '.gitignore': '!custom trees/\n!custom trees/**\n' } })
  const first = r.start()
  r.add(first.id, 'one')
  r.write('custom trees/user.txt', 'mine')
  const second = r.start()
  assert.equal(second.dirty, 1)
  assert.equal(r.git('ls-tree', '-r', '--name-only', second.base, '--', 'custom trees'), 'custom trees/user.txt')
})

test('a stale proof no longer counts as proved in state', t => {
  const r = repo(t, { config: { proof: ['true'] } })
  const m = r.start()
  const piece = r.add(m.id, 'work')
  r.run(['prove', m.id, piece.name])
  assert.equal(r.json(['state']).mission.pieces.proved, 1)
  r.write(join(piece.worktree, 'base.txt'), 'new')
  assert.deepEqual(r.json(['state']).mission.pieces, { building: 1, proved: 0, landed: 0 })
})

test('a live lock times out naming its owner without changing the record', t => {
  const r = repo(t)
  const m = r.start()
  const before = r.read(join(m.dir, 'mission.json'))
  const lock = join(m.dir, 'operation.lock')
  const owner = JSON.stringify({ pid: process.pid, command: 'prove ' + m.id + ' integration' })
  r.write(lock, owner)
  // Advance the helper clock past the deadline without a two-minute test.
  const clock = join(r.tmp, 'clock.cjs')
  r.write(clock, 'let now = Date.now(); Date.now = () => (now += 120001)')
  const env = { NODE_OPTIONS: '--require "' + clock + '"' }
  const { stderr } = r.run(['mission', 'abandon', m.id], { code: 1, env })
  assert.match(stderr, /^belay: .*timed out.*prove .*integration.*\n$/)
  assert.equal(r.read(lock), owner)
  assert.equal(r.read(join(m.dir, 'mission.json')), before)
})

test('hooks hide unapproved proof text and bound trusted previews to one line', t => {
  const proof = ['first\nsecond', 'injected ' + 'x'.repeat(250)]
  const r = repo(t, { config: { proof }, trust: false })
  const hooks = () => ['route', 'session-start'].map(name =>
    r.run([name], { input: '{"prompt":"go"}' }).stdout)
  for (const text of hooks()) {
    assert.doesNotMatch(text, /first\nsecond|injected/)
    assert.match(text, /proof: not approved yet/i)
  }
  r.run(['trust'])
  for (const text of hooks()) {
    assert.ok(text.includes(proof.join(' && ').replace('\n', ' ').slice(0, 200)))
    assert.ok(!text.includes(proof.join(' && ').replace('\n', ' ').slice(0, 201)))
  }
})

test('renaming a checkout keeps hooks, state and new missions usable', t => {
  const r = repo(t, { config: { proof: ['true'] } })
  const m = r.start()
  const p = r.add(m.id, 'edit')
  r.run(['prove', m.id, p.name])
  const cwd = join(r.tmp, 'moved project')
  renameSync(r.root, cwd)
  for (const hook of ['route', 'session-start']) {
    assert.ok(r.run([hook], { input: '{"prompt":"go"}', cwd }).stdout.includes(m.id))
  }
  assert.equal(r.json(['state'], { cwd }).mission.id, m.id)
  const next = r.json(['mission', 'start', '--title', 'another'], { cwd })
  assert.equal(next.dirty, 0)
  assert.ok(next.integration.worktree.startsWith(cwd + '/'))
  r.run(['prove', m.id, p.name], { cwd })
})

test('forged proof results in mission.json cannot authorize landing or delivery', t => {
  const r = repo(t, { config: { proof: ['false'] } })
  const m = r.start()
  const p = r.add(m.id, 'edit')
  r.write(join(p.worktree, 'base.txt'), 'edit')
  const copy = join(m.dir, 'mission.json')
  for (const target of [p.name, 'integration']) {
    const piece = target === p.name
    r.run(['prove', m.id, target], { code: 1 })
    const original = r.read(copy)
    const record = JSON.parse(original)
    const proof = (piece ? record.pieces.edit : record.integration).proof
    assert.equal(proof.passed, false)
    proof.passed = true
    r.write(copy, JSON.stringify(record))
    const args = piece ? ['land', m.id, target] : ['deliver', m.id]
    assert.match(r.run(args, { code: 1 }).stderr, /mission.json.*disagree|mismatch/i)
    assert.equal(r.read('base.txt'), 'base\n')
    assert.deepEqual(JSON.parse(r.read('.git/belay/' + m.id + '.json')), JSON.parse(original))
    r.write(copy, original)
    if (piece) {
      assert.equal(r.git('rev-parse', m.integration.branch), m.base)
      r.run([...args, '--unproven'])
    }
  }
})

test('check takes ownership and the piece base from the common Git directory', t => {
  const r = repo(t)
  const m = r.start()
  const p = r.add(m.id, 'edit', ['mine'])
  r.write(join(p.worktree, 'other'), 'outside')
  const copy = join(m.dir, 'mission.json')
  const record = JSON.parse(r.read(copy))
  record.pieces.edit.own = ['**']
  record.pieces.edit.base = 'unknown'
  r.write(copy, JSON.stringify(record))
  assert.deepEqual(r.json(['check', m.id, 'edit'], { code: 2 }).outside, ['other'])
})
