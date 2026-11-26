import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DEFAULTS = {
  port: 3777,
  cdpPort: 9222,
  mode: 'live',
  timeoutMs: 0,
  startTimeoutMs: 180000,
  stableMs: 3000,
  synthesisAttachThreshold: 30000,
  enabled: ['chatgpt', 'gemini', 'claude', 'perplexity'],
};

export function loadConfig(file = 'config.json', { argv = process.argv, env = process.env } = {}) {
  const full = path.isAbsolute(file) ? file : path.join(ROOT_DIR, file);
  let fromFile = {};
  if (fs.existsSync(full)) fromFile = JSON.parse(fs.readFileSync(full, 'utf8'));
  const config = { ...DEFAULTS, ...fromFile };
  if (env.AIGC_MODE) config.mode = env.AIGC_MODE;
  if (argv.includes('--fake')) config.mode = 'fake';
  return config;
}
