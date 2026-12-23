import assert from 'node:assert/strict'
import {
  appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, readFileSync, readlinkSync,
  rmSync, statSync, symlinkSync, truncateSync, unlinkSync,
} from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { repo } from './repo.mjs'

// Don't use git status here. It can refresh the very index we're inspecting.
function checkout(r) {
  return {
    branch: r.git('symbolic-ref', 'HEAD'),
    head: r.git('rev-parse', 'HEAD'),
    index: readFileSync(join(r.root, '.git/index')),
  }
}

function record(r, m) {
  return JSON.parse(r.read(join(m.dir, 'mission.json')))
}

test('a dirty mission sees the checkout from a subfolder and leaves the real index intact', t => {
  const file = `src/--"it's 雪".txt`
  const r = repo(t, { files: { [file]: 'old', removed: 'gone', '.gitignore': '*.tmp\n' } })
  r.write(file, 'staged')
  r.git('add', '--', file)
  r.write(file, 'unstaged')
  unlinkSync(join(r.root, 'removed'))
  r.write('new file', 'untracked')
  r.write('secret.tmp', 'ignored')
  const initial = checkout(r)
  const cwd = join(r.root, 'src')
  const ask = join(r.tmp, 'the request.md')
  r.write(ask, '  Keep the exact text.\n\n')
  const env = {
    GIT_DIR: join(r.tmp, 'bogus'), GIT_COMMON_DIR: join(r.tmp, 'common'),
    GIT_INDEX_FILE: join(r.tmp, 'index'), GIT_WORK_TREE: r.tmp, GIT_PREFIX: 'wrong/',
  }
  r.write(env.GIT_INDEX_FILE, 'do not touch')
  const m = r.json(['mission', 'start', '--title', 'Dirty', '--ask-file', relative(cwd, ask)], { cwd, env })
  assert.match(m.id, /^m-\d{8}-\d{4}-[a-f0-9]{4}$/)
  assert.equal(m.dirty, 3)
  assert.equal(record(r, m).state, 'active')
  assert.equal(record(r, m).branch, 'main')
  assert.equal(r.git('rev-parse', m.base + '^'), initial.head)
  assert.equal(r.read(join(m.dir, 'ask.md')), r.read(ask))
  assert.equal(r.read(env.GIT_INDEX_FILE), 'do not touch')
  const piece = r.add(m.id, 'edit')
  for (const folder of [m.integration.worktree, piece.worktree]) {
    assert.equal(r.read(join(folder, file)), 'unstaged')
    assert.equal(r.read(join(folder, 'new file')), 'untracked')
    for (const absent of ['removed', 'secret.tmp', '.belay']) {
      assert.equal(existsSync(join(folder, absent)), false)
    }
  }
  r.run(['clean', m.id])
  assert.deepEqual(checkout(r), initial)
  assert.equal(r.read(file), 'unstaged')
  assert.equal(r.read('new file'), 'untracked')
  assert.equal(r.read('secret.tmp'), 'ignored')
  assert.equal(existsSync(join(r.root, 'removed')), false)
  assert.equal(r.git('check-ignore', '--', '.belay/state.json'), '.belay/state.json')
})

test('mission start refuses an exclude file hard-linked to a user file', t => {
  const r = repo(t)
  const exclude = join(r.root, '.git/info/exclude')
  mkdirSync(join(r.root, '.git/info'), { recursive: true })
  rmSync(exclude, { force: true })
  linkSync(join(r.root, 'base.txt'), exclude)
  const { stderr } = r.run(['mission', 'start', '--title', 'Linked exclude'], { code: 1 })
  assert.match(stderr, /exclude/)
  assert.equal(r.read('base.txt'), 'base\n')
})

test('a TMPDIR inside the checkout does not add the scratch index to the base', t => {
  const r = repo(t, { files: { 'temp/user.txt': 'keep me' } })
  const initial = checkout(r)
  const env = { TMPDIR: join(r.root, 'temp') }
  const m = r.json(['mission', 'start', '--title', 'Nested temporary folder'], { env })
  assert.equal(m.dirty, 0)
  assert.equal(m.base, initial.head)
  assert.equal(r.read(join(m.integration.worktree, 'temp/user.txt')), 'keep me')
  assert.deepEqual(checkout(r), initial)
})

test('a tracked or symlinked .belay cannot be used for mission storage', t => {
  const r = repo(t)
  const start = ['mission', 'start', '--title', 'Unsafe storage']
  const dir = join(r.root, '.belay')
  const outside = join(r.tmp, 'outside')
  mkdirSync(outside)
  symlinkSync(outside, dir)
  assert.match(r.run(start, { code: 1 }).stderr, /\.belay/)
  assert.equal(existsSync(join(outside, 'missions')), false)
  assert.equal(readlinkSync(dir), outside)
  unlinkSync(dir)

  r.write('.belay/notes', 'my tracked file')
  r.git('add', '-f', '--', '.belay/notes')
  r.git('commit', '-qm', 'Track local files')
  const initial = checkout(r)
  assert.match(r.run(start, { code: 1 }).stderr, /\.belay/)
  assert.deepEqual(checkout(r), initial)
  assert.equal(r.read('.belay/notes'), 'my tracked file')
})

test('an explicit un-ignore cannot put .belay in a base or a piece snapshot', t => {
  const r = repo(t, { files: { '.gitignore': '!.belay/\n!.belay/**\n', user: 'v1' } })
  r.write('.belay/local.md', 'private')
  r.write('user', 'v2')
  const m = r.start()
  assert.equal(m.dirty, 1)
  assert.equal(r.git('ls-tree', '-r', '-z', '--name-only', m.base, '--', '.belay'), '')
  const piece = r.add(m.id, 'build')
  r.write(join(piece.worktree, '.belay/private.txt'), 'private')
  r.write(join(piece.worktree, 'user'), 'v3')
  const diff = r.json(['diff', m.id, piece.name])
  assert.deepEqual(diff.files.map(f => f.path), ['user'])
  assert.equal(r.read('.belay/local.md'), 'private')
})

test('mission start reports dirty submodules, including untracked files', t => {
  const r = repo(t)
  const name = 'local 雪'
  // Register a local gitlink directly. There is no transport or remote to contact.
  r.git('init', '-q', name)
  const sub = (...args) => r.git('-C', name, ...args)
  r.write(join(name, 'lib.js'), 'v1')
  sub('add', '--', 'lib.js')
  sub('commit', '-qm', 'Library')
  r.git('config', '-f', '.gitmodules', 'submodule.local.path', name)
  r.git('config', '-f', '.gitmodules', 'submodule.local.url', './local')
  r.git('config', 'submodule.local.active', 'true')
  r.git('add', '--', '.gitmodules')
  r.git('update-index', '--add', '--cacheinfo', '160000', sub('rev-parse', 'HEAD'), name)
  r.git('commit', '-qm', 'Add local submodule')
  const initial = checkout(r)
  const subIndex = join(r.root, name, '.git/index')
  const originalIndex = readFileSync(subIndex)
  const start = ['mission', 'start', '--title', 'Dirty submodule']
  for (const file of ['lib.js', 'untracked.js']) {
    r.write(join(name, file), 'local edit')
    const { stderr } = r.run(start, { code: 1 })
    assert.ok(stderr.includes(name), stderr)
    assert.match(stderr, /submodule/i)
    assert.equal(r.read(join(name, file)), 'local edit')
    assert.deepEqual(checkout(r), initial)
    assert.deepEqual(readFileSync(subIndex), originalIndex)
    r.write(join(name, 'lib.js'), 'v1')
  }
})

test('relative and absolute worktree roots are used for integration and pieces', t => {
  const r = repo(t)
  for (const worktrees of ['custom trees', join(r.tmp, 'outside trees')]) {
    r.write('belay.json', JSON.stringify({ worktrees }))
    r.git('add', '--', 'belay.json')
    r.git('commit', '-qm', 'Set workspace location')
    const m = r.start()
    const p = r.add(m.id, 'sample')
    const base = worktrees.startsWith('/') ? worktrees : join(r.root, worktrees)
    assert.equal(m.integration.worktree, join(base, m.id, 'integration'))
    assert.equal(p.worktree, join(base, m.id, p.name))
    assert.equal(r.read(join(p.worktree, 'base.txt')), 'base\n')
    r.run(['clean', m.id])
    assert.equal(existsSync(p.worktree), false)
    assert.equal(existsSync(m.integration.worktree), false)
  }
})

test('deliver requires proof of the integration head, previews, then applies only worktree changes', t => {
  const r = repo(t, { files: { edit: 'old', remove: 'old', alias: 'old' } })
  r.write('edit', 'staged')
  r.git('add', '--', 'edit')
  r.write('edit', 'draft')
  const backup = join(r.tmp, 'backup')
  linkSync(join(r.root, 'edit'), backup)
  const initial = checkout(r)
  const m = r.start()
  const p = r.add(m.id, 'edit')
  const script = `bin/--新 "tool" 'x'`
  const binary = Buffer.from([0x00, 0x80, 0xff, 0x0a])
  r.write(join(p.worktree, 'edit'), binary)
  r.write(join(p.worktree, script), '#!/bin/sh\nexit 0\n')
  chmodSync(join(p.worktree, script), 0o755)
  unlinkSync(join(p.worktree, 'remove'))
  unlinkSync(join(p.worktree, 'alias'))
  symlinkSync(script, join(p.worktree, 'alias'))
  r.run(['land', m.id, p.name, '--unproven'])
  const heads = () => [p, m.integration].map(target => r.git('rev-parse', target.branch))
  const landed = heads()
  r.run(['mission', 'proof', m.id, '--cmd', 'true', '--cmd', 'test -x alias'])
  const prove = ['prove', m.id, 'integration']
  const deliver = ['deliver', m.id]
  r.run(deliver, { code: 1 })
  const scratch = join(m.integration.worktree, 'extra')
  r.write(scratch, 'uncommitted integration edit')
  r.run(prove)
  unlinkSync(scratch)
  r.run(deliver, { code: 1 })
  r.run(prove)
  // A result can match the head exactly but cover only part of the pinned proof.
  const incomplete = record(r, m)
  incomplete.integration.proof.commands.pop()
  r.write(join(m.dir, 'mission.json'), JSON.stringify(incomplete))
  r.write(join(r.root, '.git/belay', m.id + '.json'), JSON.stringify(incomplete))
  assert.match(r.run(deliver, { code: 1 }).stderr, /proof|prove/i)
  assert.equal(r.read('edit'), 'draft')
  r.run(prove)
  const preview = r.json([...deliver, '--dry-run'])
  assert.deepEqual(preview.applied.sort(), ['alias', script, 'edit', 'remove'].sort())
  assert.deepEqual(preview.conflicts, [])
  assert.equal(preview.branch, m.integration.branch)
  assert.equal(preview.headMoved, false)
  assert.equal(record(r, m).state, 'active')
  assert.equal(r.read('edit'), 'draft')
  assert.equal(r.read('remove'), 'old')
  assert.equal(r.read('alias'), 'old')
  assert.equal(existsSync(join(r.root, 'bin')), false)
  assert.deepEqual(checkout(r), initial)
  r.run(['clean', m.id], { code: 1 })
  const result = r.json(deliver)
  assert.deepEqual(result.applied.sort(), preview.applied)
  assert.deepEqual(result.conflicts, [])
  assert.equal(result.headMoved, false)
  assert.deepEqual(readFileSync(join(r.root, 'edit')), binary)
  assert.equal(r.read(backup), 'draft')
  assert.equal(existsSync(join(r.root, 'remove')), false)
  assert.equal(readlinkSync(join(r.root, 'alias')), script)
  assert.equal(r.read(script), '#!/bin/sh\nexit 0\n')
  assert.ok(statSync(join(r.root, script)).mode & 0o100)
  assert.equal(record(r, m).state, 'delivered')
  r.run([...deliver, '--unproven'], { code: 1 })
  r.run(['clean', m.id])
  for (const target of [p, m.integration]) assert.equal(existsSync(target.worktree), false)
  assert.deepEqual(heads(), landed)
  assert.deepEqual(checkout(r), initial)
})

test('delivery streams a sparse blob larger than 256 MiB without truncating it', t => {
  const r = repo(t)
  r.git('config', 'core.bigFileThreshold', '1m')
  const m = r.start()
  const p = r.add(m.id, 'large')
  const path = join(p.worktree, 'large.bin')
  r.write(path, 'first')
  truncateSync(path, 257 * 1024 * 1024)
  appendFileSync(path, 'last')
  const hash = r.git('hash-object', '--', path)
  r.run(['land', m.id, p.name, '--unproven'])
  const { conflicts } = r.json(['deliver', m.id, '--unproven'])
  assert.deepEqual(conflicts, [])
  assert.equal(r.git('hash-object', '--', 'large.bin'), hash)
})

test('a failed smudge filter leaves its file intact and lets delivery continue', t => {
  const r = repo(t, { files: { '.gitattributes': 'bad filter=broken\n', bad: 'old' } })
  const m = r.start()
  const p = r.add(m.id, 'filter')
  r.write(join(p.worktree, 'bad'), 'new')
  r.write(join(p.worktree, 'later'), 'deliver me')
  r.run(['land', m.id, p.name, '--unproven'])
  r.git('config', 'filter.broken.clean', 'cat')
  r.git('config', 'filter.broken.smudge', 'exit 37')
  r.git('config', 'filter.broken.required', 'true')
  const result = r.json(['deliver', m.id, '--unproven'], { code: 2 })
  assert.deepEqual(result.conflicts, ['bad'])
  assert.deepEqual(result.applied, ['later'])
  assert.equal(r.read('bad'), 'old')
  assert.equal(r.read('later'), 'deliver me')
  assert.equal(record(r, m).state, 'active')
})

test('smudge failures during either kind of structural swap preserve the originals', t => {
  const r = repo(t, { files: {
    '.gitattributes': 'expand/bad filter=broken\ncollapse filter=broken\n',
    expand: 'original file', 'collapse/nested/leaf': 'original leaf',
  } })
  const m = r.start()
  const p = r.add(m.id, 'filter')
  unlinkSync(join(p.worktree, 'expand'))
  r.write(join(p.worktree, 'expand/a'), 'first child')
  r.write(join(p.worktree, 'expand/bad'), 'second child')
  rmSync(join(p.worktree, 'collapse'), { recursive: true })
  r.write(join(p.worktree, 'collapse'), 'new file')
  r.write(join(p.worktree, 'other'), 'independent')
  r.run(['land', m.id, p.name, '--unproven'])
  r.git('config', 'filter.broken.clean', 'cat')
  r.git('config', 'filter.broken.smudge', 'exit 37')
  r.git('config', 'filter.broken.required', 'true')
  const result = r.json(['deliver', m.id, '--unproven'], { code: 2 })
  assert.deepEqual(result.applied, ['other'])
  assert.ok(result.conflicts.includes('expand/bad'))
  assert.ok(result.conflicts.includes('collapse'))
  assert.equal(r.read('expand'), 'original file')
  assert.equal(r.read('collapse/nested/leaf'), 'original leaf')
  assert.equal(r.read('other'), 'independent')
})

test('a write failure in one folder does not abort other deliveries', {
  skip: process.getuid() === 0 && 'root can write to a read-only folder',
}, t => {
  const r = repo(t, { files: { 'blocked/file': 'old', later: 'old' } })
  const m = r.start()
  const p = r.add(m.id, 'write')
  for (const path of ['blocked/file', 'later']) r.write(join(p.worktree, path), 'new')
  r.run(['land', m.id, p.name, '--unproven'])
  const dir = join(r.root, 'blocked')
  chmodSync(dir, 0o555)
  try {
    const result = r.json(['deliver', m.id, '--unproven'], { code: 2 })
    assert.deepEqual(result.conflicts, ['blocked/file'])
    assert.deepEqual(result.applied, ['later'])
    assert.equal(r.read('blocked/file'), 'old')
    assert.equal(r.read('later'), 'new')
  } finally {
    chmodSync(dir, 0o755)
  }
})

function filteredRepo(t) {
  const r = repo(t, { files: {
    '.gitattributes': '*.win text eol=crlf\n*.view filter=local\n',
    'lines.win': 'before\r\n', 'label.view': 'stored before\n',
  } })
  r.git('config', 'filter.local.clean', "sed 's/^checkout /stored /'")
  r.git('config', 'filter.local.smudge', "sed 's/^stored /checkout /'")
  r.git('config', 'filter.local.required', 'true')
  r.write('label.view', 'checkout before\n')
  return r
}

test('delivery compares and writes CRLF and clean/smudge files through Git', t => {
  const r = filteredRepo(t)
  const initial = checkout(r)
  const m = r.start()
  assert.equal(m.dirty, 0)
  const p = r.add(m.id, 'filtered')
  r.write(join(p.worktree, 'lines.win'), 'after\r\n')
  r.write(join(p.worktree, 'label.view'), 'checkout after\n')
  r.run(['land', m.id, p.name, '--unproven'])
  assert.equal(r.git('show', p.branch + ':label.view'), 'stored after')
  r.run(['deliver', m.id, '--unproven'])
  assert.equal(r.read('lines.win'), 'after\r\n')
  assert.equal(r.read('label.view'), 'checkout after\n')
  assert.deepEqual(checkout(r), initial)
})

test('delivery compares under the original attributes and writes under the new ones', t => {
  const r = repo(t, { files: {
    '.gitattributes': '*.txt text eol=crlf\n', 'f.txt': 'before\r\n',
  } })
  const m = r.start()
  const p = r.add(m.id, 'attributes')
  r.write(join(p.worktree, '.gitattributes'), '*.txt -text\n')
  r.write(join(p.worktree, 'f.txt'), 'after\n')
  r.run(['land', m.id, p.name, '--unproven'])
  const args = ['deliver', m.id, '--unproven']
  const preview = r.json([...args, '--dry-run'])
  assert.deepEqual(preview.conflicts, [])
  assert.equal(r.read('f.txt'), 'before\r\n')
  assert.deepEqual(r.json(args), preview)
  assert.equal(r.read('.gitattributes'), '*.txt -text\n')
  assert.equal(r.read('f.txt'), 'after\n')
})

test('a file becoming a folder uses the new folder’s own checkout attributes', t => {
  const r = repo(t, { files: { folder: 'old' } })
  const m = r.start()
  const p = r.add(m.id, 'folder')
  unlinkSync(join(p.worktree, 'folder'))
  r.write(join(p.worktree, 'folder/.gitattributes'), '*.txt text eol=crlf\n')
  r.write(join(p.worktree, 'folder/foo.txt'), 'hello\r\n')
  r.run(['land', m.id, p.name, '--unproven'])
  r.run(['deliver', m.id, '--unproven'])
  assert.equal(r.read('folder/foo.txt'), 'hello\r\n')
})

test('check --restore recreates CRLF and clean/smudge working copies', t => {
  const r = filteredRepo(t)
  const m = r.start()
  const p = r.add(m.id, 'restricted', ['owned'])
  r.write(join(p.worktree, 'lines.win'), 'after\r\n')
  r.write(join(p.worktree, 'label.view'), 'checkout after\n')
  r.run(['check', m.id, p.name, '--restore'])
  assert.equal(r.read(join(p.worktree, 'lines.win')), 'before\r\n')
  assert.equal(r.read(join(p.worktree, 'label.view')), 'checkout before\n')
  assert.deepEqual(r.json(['diff', m.id, p.name]).files, [])
})

test('delivery leaves concurrent edits, mode changes and symlink substitutions alone', t => {
  const r = repo(t, { files: {
    edit: 'old', mode: 'old', link: 'target', target: 'target', deleted: 'old', keep: 'old',
  } })
  const m = r.start()
  const p = r.add(m.id, 'edit')
  const conflicts = ['edit', 'mode', 'link', 'deleted', 'new', 'redirect/file']
  for (const file of [...conflicts, 'safe']) r.write(join(p.worktree, file), 'mission')
  unlinkSync(join(p.worktree, 'keep'))
  r.run(['land', m.id, p.name, '--unproven'])

  r.git('commit', '--allow-empty', '-qm', 'Advance the checkout')
  r.write('edit', 'my edit')
  r.write('new', 'my new file')
  r.write('keep', 'do not delete')
  chmodSync(join(r.root, 'mode'), 0o755)
  unlinkSync(join(r.root, 'deleted'))
  unlinkSync(join(r.root, 'link'))
  symlinkSync('target', join(r.root, 'link'))
  const outside = join(r.tmp, 'outside')
  mkdirSync(outside)
  symlinkSync(outside, join(r.root, 'redirect'))
  const initial = checkout(r)
  const delivery = ['deliver', m.id, '--unproven']
  for (const args of [[...delivery, '--dry-run'], delivery]) {
    const result = r.json(args, { code: 2 })
    assert.equal(result.headMoved, true)
    assert.deepEqual(result.applied, ['safe'])
    assert.deepEqual(result.conflicts.sort(), [...conflicts, 'keep'].sort())
  }
  assert.equal(r.read('safe'), 'mission')
  assert.equal(r.read('edit'), 'my edit')
  assert.equal(r.read('new'), 'my new file')
  assert.equal(r.read('keep'), 'do not delete')
  assert.equal(r.read('mode'), 'old')
  assert.ok(statSync(join(r.root, 'mode')).mode & 0o100)
  assert.equal(existsSync(join(r.root, 'deleted')), false)
  assert.equal(readlinkSync(join(r.root, 'link')), 'target')
  assert.equal(r.read('target'), 'target')
  assert.equal(readlinkSync(join(r.root, 'redirect')), outside)
  assert.equal(existsSync(join(outside, 'file')), false)
  assert.deepEqual(checkout(r), initial)
  assert.equal(record(r, m).state, 'active')
  r.run(['clean', m.id], { code: 1 })
})

test('headMoved compares commits even when the mission started detached, and abandonment blocks delivery', t => {
  const r = repo(t)
  r.git('switch', '-q', '--detach')
  const m = r.start()
  assert.equal(record(r, m).branch, null)
  const p = r.add(m.id, 'edit')
  r.write(join(p.worktree, 'base.txt'), 'new')
  r.run(['land', m.id, p.name, '--unproven'])
  r.git('switch', '-q', 'main')
  const deliver = ['deliver', m.id, '--unproven']
  assert.equal(r.json([...deliver, '--dry-run']).headMoved, false)
  r.run(['mission', 'abandon', m.id])
  assert.equal(record(r, m).state, 'abandoned')
  assert.match(r.run(deliver, { code: 1 }).stderr, /abandon|active/i)
  assert.equal(r.read('base.txt'), 'base\n')
  assert.equal(r.read(join(p.worktree, 'base.txt')), 'new')
})

test('delivery retries accept already applied updates, additions and deletions', t => {
  const r = repo(t, { files: { existing: 'old', remove: 'old', retry: 'old' } })
  const m = r.start()
  const p = r.add(m.id, 'retry')
  for (const path of ['existing', 'new', 'retry']) r.write(join(p.worktree, path), 'result')
  unlinkSync(join(p.worktree, 'remove'))
  r.run(['land', m.id, p.name, '--unproven'])
  r.write('retry', 'local edit')
  const args = ['deliver', m.id, '--unproven']
  assert.deepEqual(r.json(args, { code: 2 }).conflicts, ['retry'])
  assert.equal(r.read('retry'), 'local edit')
  assert.equal(r.read('existing'), 'result')
  assert.equal(r.read('new'), 'result')
  assert.equal(existsSync(join(r.root, 'remove')), false)
  r.write('retry', 'result')
  const files = ['existing', 'new', 'retry']
  const inodes = () => files.map(path => statSync(join(r.root, path)).ino)
  const before = inodes()
  assert.deepEqual(r.json(args).conflicts, [])
  assert.deepEqual(inodes(), before)
  assert.equal(record(r, m).state, 'delivered')
})

test('delivery plans both file and folder swaps and retries after manual resolution', t => {
  const r = repo(t, { files: { file: 'one', 'dir/nested/leaf': 'two', retry: 'old' } })
  const m = r.start()
  const p = r.add(m.id, 'swap')
  unlinkSync(join(p.worktree, 'file'))
  r.write(join(p.worktree, 'file/leaf'), 'new leaf')
  rmSync(join(p.worktree, 'dir'), { recursive: true })
  r.write(join(p.worktree, 'dir'), 'new file')
  r.write(join(p.worktree, 'retry'), 'resolved')
  r.run(['land', m.id, p.name, '--unproven'])
  r.write('retry', 'local edit')
  const initial = checkout(r)
  const args = ['deliver', m.id, '--unproven']
  const preview = r.json([...args, '--dry-run'], { code: 2 })
  assert.deepEqual(preview.conflicts, ['retry'])
  assert.deepEqual([...preview.applied].sort(), ['dir', 'dir/nested/leaf', 'file', 'file/leaf'])
  assert.equal(r.read('file'), 'one')
  assert.equal(r.read('dir/nested/leaf'), 'two')
  const result = r.json(args, { code: 2 })
  assert.deepEqual(result, preview)
  assert.equal(r.read('file/leaf'), 'new leaf')
  assert.equal(r.read('dir'), 'new file')
  assert.equal(r.read('retry'), 'local edit')
  r.write('retry', 'resolved')
  assert.deepEqual(r.json(args).conflicts, [])
  assert.equal(record(r, m).state, 'delivered')
  assert.deepEqual(checkout(r), initial)
})

test('a user edit or unrelated folder blocks a structural swap without losing work', t => {
  const r = repo(t, { files: { file: 'one', 'dir/leaf': 'two', 'blocked/leaf': 'three' } })
  const m = r.start()
  const p = r.add(m.id, 'swap')
  unlinkSync(join(p.worktree, 'file'))
  r.write(join(p.worktree, 'file/leaf'), 'new leaf')
  for (const dir of ['dir', 'blocked']) {
    rmSync(join(p.worktree, dir), { recursive: true })
    r.write(join(p.worktree, dir), 'new file')
  }
  r.run(['land', m.id, p.name, '--unproven'])
  r.write('file', 'local file')
  r.write('dir/leaf', 'local leaf')
  const mine = join(r.root, 'blocked/mine')
  mkdirSync(mine)
  const result = r.json(['deliver', m.id, '--unproven'], { code: 2 })
  for (const path of ['blocked', 'dir', 'dir/leaf', 'file', 'file/leaf']) {
    assert.ok(result.conflicts.includes(path), path)
  }
  assert.equal(r.read('file'), 'local file')
  assert.equal(r.read('dir/leaf'), 'local leaf')
  assert.ok(statSync(mine).isDirectory())
})

test('clean preserves unlanded work and edits made after landing, unless forced', t => {
  const r = repo(t)
  const m = r.start()
  const p = r.add(m.id, 'unfinished')
  const edit = join(p.worktree, 'new file')
  const clean = ['clean', m.id]
  r.write(edit, 'unlanded')
  assert.match(r.run(clean, { code: 1 }).stderr, /unfinished/)
  assert.equal(r.read(edit), 'unlanded')
  r.run(['land', m.id, p.name, '--unproven'])
  r.run(['deliver', m.id, '--unproven'])
  r.write(edit, 'more work')
  r.run(clean, { code: 1 })
  assert.equal(r.read(edit), 'more work')
  r.run([...clean, '--force'])
  assert.equal(existsSync(p.worktree), false)
  assert.equal(existsSync(m.integration.worktree), false)
  assert.equal(r.read('new file'), 'unlanded')
})

test('clean refuses staged-only work but ignores installed node_modules', t => {
  const r = repo(t, { files: { 'base.txt': 'base\n', '.gitignore': 'node_modules/\n' } })
  const m = r.start()
  const p = r.add(m.id, 'staged')
  const file = join(p.worktree, 'base.txt')
  r.write(file, 'only in the index')
  r.git('-C', p.worktree, 'add', '--', 'base.txt')
  r.write(file, 'base\n')
  r.run(['clean', m.id], { code: 1 })
  assert.equal(r.git('-C', p.worktree, 'show', ':base.txt'), 'only in the index')
  assert.ok(existsSync(m.integration.worktree))
  r.git('-C', p.worktree, 'restore', '--staged', '--', 'base.txt')
  for (const { worktree } of [p, m.integration]) r.write(join(worktree, 'node_modules/pkg/index.js'), 'dependency')
  r.run(['clean', m.id])
  assert.equal(existsSync(p.worktree), false)
  assert.equal(existsSync(m.integration.worktree), false)
})

test('piece drop saves the work and ignores installed node_modules', t => {
  const r = repo(t, { files: { '.gitignore': 'node_modules/\n' } })
  const m = r.start()
  const p = r.add(m.id, 'installed')
  r.write(join(p.worktree, 'node_modules/pkg/index.js'), 'dependency')
  r.write(join(p.worktree, 'src.js'), 'keep me')
  r.run(['piece', 'drop', m.id, p.name])
  const ref = 'refs/belay/dropped/' + m.id + '/' + p.name
  assert.equal(r.git('show', ref + ':src.js'), 'keep me')
  assert.equal(r.git('ls-tree', '-r', '--name-only', ref, '--', 'node_modules'), '')
  assert.equal(existsSync(p.worktree), false)
})

test('a chmod stales the proof and blocks clean even with core.fileMode disabled', t => {
  const r = repo(t)
  r.git('config', 'core.fileMode', 'false')
  const m = r.start()
  const p = r.add(m.id, 'mode')
  r.run(['mission', 'proof', m.id, '--cmd', 'true'])
  r.run(['prove', m.id, p.name])
  const file = join(p.worktree, 'base.txt')
  chmodSync(file, 0o755)
  assert.equal(r.json(['status', m.id]).pieces.mode.proof, 'stale')
  r.run(['clean', m.id], { code: 1 })
  assert.ok(statSync(file).mode & 0o100)
})

test('deliver refuses a proof that went stale in the integration folder', t => {
  const r = repo(t)
  const m = r.start()
  const piece = r.add(m.id, 'change')
  r.write(join(piece.worktree, 'base.txt'), 'updated')
  r.run(['land', m.id, piece.name, '--unproven'])
  r.run(['mission', 'proof', m.id, '--cmd', 'true'])
  r.run(['prove', m.id, 'integration'])
  r.write(join(m.integration.worktree, 'base.txt'), 'edited after proof')
  assert.match(r.run(['deliver', m.id], { code: 1 }).stderr, /changed since it was proved/)
  assert.equal(r.read('base.txt'), 'base\n')
})
