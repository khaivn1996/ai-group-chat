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
