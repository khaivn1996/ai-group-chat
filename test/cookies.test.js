import { test, after } from 'node:test';
import { equal, deepEqual, ok, throws } from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { toPlaywrightCookies, importCookies } from '../src/cookies.js';

// Định dạng của extension Cookie-Editor (Export → JSON). Giá trị giả.
const exported = [
  { domain: '.example.com', expirationDate: 1893456000.5, hostOnly: false, httpOnly: true, name: 'sid', path: '/', sameSite: 'no_restriction', secure: true, session: false, storeId: '0', value: 'FAKE1' },
  { domain: 'www.example.com', hostOnly: true, httpOnly: false, name: 'pref', path: '/', sameSite: 'lax', secure: false, session: true, value: 'FAKE2' },
  { domain: 'www.example.com', hostOnly: true, httpOnly: false, name: 'nosite', path: '/', sameSite: null, secure: true, session: true, value: 'FAKE3' },
];

test('maps Cookie-Editor export to Playwright cookies', () => {
  deepEqual(toPlaywrightCookies(exported), [
    { name: 'sid', value: 'FAKE1', domain: '.example.com', path: '/', secure: true, httpOnly: true, sameSite: 'None', expires: 1893456000 },
    { name: 'pref', value: 'FAKE2', domain: 'www.example.com', path: '/', secure: false, httpOnly: false, sameSite: 'Lax', expires: -1 },
    { name: 'nosite', value: 'FAKE3', domain: 'www.example.com', path: '/', secure: true, httpOnly: false, sameSite: 'Lax', expires: -1 },
  ]);
});

test('sameSite None without secure is upgraded to secure (Chrome rejects it otherwise)', () => {
  equal(toPlaywrightCookies([{ ...exported[0], secure: false }])[0].secure, true);
});

test('rejects files that are not a cookie export', () => {
  throws(() => toPlaywrightCookies({ hello: 1 }), /không phải danh sách cookie/);
  throws(() => toPlaywrightCookies([{ foo: 1 }]), /không phải danh sách cookie/);
});

const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
let browser;
after(() => browser?.close());

test('importCookies loads cookies into a running Chrome over CDP', { skip: !CHROME }, async () => {
  const port = 9400 + Math.floor(Math.random() * 400);
  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: [`--remote-debugging-port=${port}`] });
  const n = await importCookies({ port, cookies: toPlaywrightCookies(exported) });
  equal(n, 3);
  const cdp = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const names = (await cdp.contexts()[0].cookies('https://www.example.com')).map((c) => c.name);
  ok(names.includes('sid') && names.includes('pref'));
});
