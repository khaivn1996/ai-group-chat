import { test } from 'node:test';
import { equal, notEqual, match } from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codeVersion } from '../src/version.js';

test('codeVersion is stable and changes when a code file changes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ver-'));
  fs.mkdirSync(path.join(dir, 'src'));
  fs.mkdirSync(path.join(dir, 'public'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), '1');
  fs.writeFileSync(path.join(dir, 'public', 'app.js'), '1');
  const v1 = codeVersion(dir);
  match(v1, /^[0-9a-f]{12}$/);
  equal(codeVersion(dir), v1);
  fs.writeFileSync(path.join(dir, 'public', 'app.js'), '22');
  notEqual(codeVersion(dir), v1);
});
