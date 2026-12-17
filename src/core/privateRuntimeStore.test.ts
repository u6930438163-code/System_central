import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { atomicPrivateWriteFile, ensurePrivateDirectory, readPrivateFile } from './privateRuntimeStore';

test('private runtime writes are atomic with exclusive owner permissions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-private-'));
  try {
    const file = path.join(root, 'data', 'auth.json');
    atomicPrivateWriteFile(file, '{"version":1}');
    atomicPrivateWriteFile(file, '{"version":2}');
    assert.equal(readPrivateFile(file, 100), '{"version":2}');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['auth.json']);
    assert.throws(() => readPrivateFile(file, 3));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rejects symlink destinations, parent links and hardlinks without touching other data', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-link-'));
  try {
    const original = path.join(root, 'original');
    fs.writeFileSync(original, 'untouched');
    const symlink = path.join(root, 'symlink');
    fs.symlinkSync(original, symlink);
    assert.throws(() => atomicPrivateWriteFile(symlink, 'bad'));
    assert.throws(() => readPrivateFile(symlink, 100));
    const hardlink = path.join(root, 'hardlink');
    fs.linkSync(original, hardlink);
    assert.throws(() => atomicPrivateWriteFile(hardlink, 'bad'));
    assert.throws(() => readPrivateFile(hardlink, 100));
    fs.mkdirSync(path.join(root, 'dir'));
    fs.symlinkSync(path.join(root, 'dir'), path.join(root, 'dirlink'));
    assert.throws(() => ensurePrivateDirectory(path.join(root, 'dirlink')));
    assert.equal(fs.readFileSync(original, 'utf8'), 'untouched');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
