import { test } from 'node:test';
import { equal } from 'node:assert/strict';
import { chooseMode } from '../scripts/start.js';

test('flags win over prompt', () => {
  equal(chooseMode({ argv: ['--tray'], isTTY: true, answer: '2' }), 'tray');
  equal(chooseMode({ argv: ['--here'], isTTY: true, answer: '1' }), 'here');
});

test('prompt: Enter or 1 → tray, 2 → here', () => {
  equal(chooseMode({ argv: [], isTTY: true, answer: '' }), 'tray');
  equal(chooseMode({ argv: [], isTTY: true, answer: '1' }), 'tray');
  equal(chooseMode({ argv: [], isTTY: true, answer: ' 2 ' }), 'here');
  equal(chooseMode({ argv: [], isTTY: true, answer: 'k' }), 'tray');
});

test('no terminal (piped / launched by a tool) → run here, never block on a prompt', () => {
  equal(chooseMode({ argv: [], isTTY: false, answer: undefined }), 'here');
});

import { whenRunning } from '../scripts/start.js';

test('already running: same code → just open; older code → restart it', () => {
  equal(whenRunning({ runningVersion: 'abc', currentVersion: 'abc' }), 'open');
  equal(whenRunning({ runningVersion: 'old', currentVersion: 'abc' }), 'restart');
  equal(whenRunning({ runningVersion: undefined, currentVersion: 'abc' }), 'restart'); // server quá cũ, chưa báo version
});
