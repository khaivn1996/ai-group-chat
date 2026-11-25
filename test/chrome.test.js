import { test } from 'node:test';
import { equal, ok, deepEqual } from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromeArgs, chromeVersion, readMode, writeMode } from '../src/chrome.js';

const base = { port: 9222, profileDir: 'D:/x/.chrome-profile', version: '158.0.8127.37', urls: ['https://a/', 'https://b/'] };

test('hidden mode: headless, real-Chrome user agent, no start urls', () => {
  const args = chromeArgs({ ...base, show: false });
  ok(args.includes('--headless=new'));
  ok(args.includes('--remote-debugging-port=9222'));
  ok(args.includes('--remote-debugging-address=127.0.0.1'));
  ok(args.includes('--user-data-dir=D:/x/.chrome-profile'));
  ok(args.includes('--window-size=1920,1080'));
  const ua = args.find((a) => a.startsWith('--user-agent='));
  ok(ua.includes('Chrome/158.0.0.0'));
  ok(!ua.includes('Headless'));
  ok(!args.includes('https://a/'));
  ok(args.includes('--disable-background-timer-throttling'));
});

test('show mode: normal window, opens start urls, no UA override', () => {
  const args = chromeArgs({ ...base, show: true });
  ok(!args.some((a) => a.startsWith('--headless')));
  ok(!args.some((a) => a.startsWith('--user-agent')));
  deepEqual(args.slice(-2), ['https://a/', 'https://b/']);
});

test('chromeVersion reads version folder next to chrome.exe', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chr-'));
  fs.mkdirSync(path.join(dir, '158.0.8127.37'));
  fs.mkdirSync(path.join(dir, 'SetupMetrics'));
  fs.writeFileSync(path.join(dir, 'chrome.exe'), '');
  equal(chromeVersion(path.join(dir, 'chrome.exe')), '158.0.8127.37');
  equal(chromeVersion(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'chr-')), 'chrome.exe')), null);
});

test('mode file round-trip, default hidden', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-'));
  equal(readMode(dir), 'hidden');
  writeMode(dir, 'shown');
  equal(readMode(dir), 'shown');
});
