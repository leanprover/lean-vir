import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const script = resolve('scripts/pr-message.sh');

function run(args) {
  return spawnSync('bash', [script, ...args], { encoding: 'utf8' });
}

test('accepts concise plain type: summary titles and prints scaffold', () => {
  const result = run([
    '--title',
    'feat: expose public dismiss layers on Document',
    '--summary',
    'This PR exposes public dismiss layers over the shared stack.',
    '--change',
    'Delegate React.useDismiss to Document.addDismissLayer.',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^pr_title=feat: expose public dismiss layers on Document$/m);
  assert.match(result.stdout, /## PR Title\nfeat: expose public dismiss layers on Document\n/);
  assert.match(
    result.stdout,
    /## PR Body\nThis PR exposes public dismiss layers over the shared stack\.\n\n- Delegate React\.useDismiss to Document\.addDismissLayer\.\n/,
  );
});

test('rejects scoped type(scope): titles', () => {
  for (const title of [
    'feat(browser): add dismiss layer',
    'fix(bench): tighten timing output',
    'chore(quickstart): pin runtime',
  ]) {
    const result = run(['--title', title]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /without a '\(scope\)' parenthetical/);
  }
});

test('rejects tool prefixes, unknown types, malformed spacing, and multiline titles', () => {
  const toolPrefix = run(['--title', '[codex] feat: add helper']);
  assert.equal(toolPrefix.status, 2);
  assert.match(toolPrefix.stderr, /tool or generator prefixes/);

  for (const bad of [
    'update files',
    'unknown: add helper',
    'feat:  double space',
    'feat: trailing space ',
    'feat:',
  ]) {
    const result = run(['--title', bad]);
    assert.equal(result.status, 2, `expected rejection for ${JSON.stringify(bad)}`);
    assert.match(result.stderr, /<type>: <summary>/);
  }

  const multiline = run(['--title', 'feat: first line\nsecond line']);
  assert.equal(multiline.status, 2);
  assert.match(multiline.stderr, /single line/);
});

test('warns on stderr when a valid title exceeds 72 characters', () => {
  const longTitle = 'feat: ' + 'a'.repeat(67);
  assert.equal(longTitle.length, 73);
  const result = run(['--title', longTitle]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /warning: PR title is 73 characters/);
  assert.match(result.stdout, new RegExp(`^pr_title=${longTitle}$`, 'm'));
});

test('validates explicit --summary paragraphs', () => {
  const badPrefix = run([
    '--title',
    'docs: clarify PR metadata rules',
    '--summary',
    'Updates PR metadata rules.',
  ]);
  assert.equal(badPrefix.status, 2);
  assert.match(badPrefix.stderr, /must start with "This PR "/);

  const multiline = run([
    '--title',
    'docs: clarify PR metadata rules',
    '--summary',
    'This PR updates docs.\nSecond line.',
  ]);
  assert.equal(multiline.status, 2);
  assert.match(multiline.stderr, /single paragraph/);
});

test('supports --backport-of with non-main --base', () => {
  const onMain = run(['--title', 'fix: keep runtime alive', '--backport-of', '400']);
  assert.equal(onMain.status, 2);
  assert.match(onMain.stderr, /non-main target/);

  const valid = run([
    '--title',
    'fix: keep runtime alive',
    '--base',
    'release/v4.37.1',
    '--backport-of',
    '400',
  ]);
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /This PR backports #400 to release\/v4\.37\.1\./);
  assert.match(valid.stdout, /- Source PR: https:\/\/github\.com\/leanprover\/lean-vir\/pull\/400\./);
});
