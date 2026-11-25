// npm start: hỏi chạy ngầm ở khay hệ thống (mặc định) hay chạy ngay trong cửa sổ này.
//   npm start -- --tray   → khay hệ thống, không hỏi
//   npm start -- --here   → chạy trong cửa sổ này, không hỏi
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadConfig, ROOT_DIR } from '../src/config.js';

/** @returns {'tray'|'here'} */
export function chooseMode({ argv, isTTY, answer }) {
  if (argv.includes('--tray')) return 'tray';
  if (argv.includes('--here')) return 'here';
  if (!isTTY) return 'here'; // không có người gõ → không chặn bằng câu hỏi
  return (answer ?? '').trim() === '2' ? 'here' : 'tray';
}

async function serverRunning(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

function openBrowser(url) {
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

async function main() {
  const argv = process.argv.slice(2);
  const config = loadConfig();
  const url = `http://127.0.0.1:${config.port}`;

  if (await serverRunning(config.port)) {
    console.log(`AI Group Chat đã đang chạy: ${url}`);
    openBrowser(url);
    return;
  }

  let answer;
  const isTTY = Boolean(process.stdin.isTTY);
  if (isTTY && !argv.includes('--tray') && !argv.includes('--here')) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    console.log('Chọn cách chạy AI Group Chat:');
    console.log('  [1] Chạy ngầm ở khay hệ thống (khuyên dùng, đóng cửa sổ này cũng không sao)');
    console.log('  [2] Chạy ngay trong cửa sổ này (đóng cửa sổ là tắt)');
    answer = await rl.question('Chọn (Enter = 1): ');
    rl.close();
  }

  if (chooseMode({ argv, isTTY, answer }) === 'tray') {
    // Tạo tiến trình khay qua WMI để nó tách hẳn khỏi cửa sổ/terminal hiện tại
    // (một số terminal, vd. VS Code, tắt cả tiến trình con khi đóng).
    const script = path.join(ROOT_DIR, 'scripts', 'tray.ps1');
    const trayCmd = `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${script}"`;
    const ps = `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${trayCmd.replace(/'/g, "''")}'; CurrentDirectory = '${ROOT_DIR.replace(/'/g, "''")}' }; exit $r.ReturnValue`;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, encoding: 'utf8' });
    if (r.status !== 0) {
      console.error('Không mở được biểu tượng khay hệ thống. Chạy trong cửa sổ này thay thế.');
      return runHere(argv);
    }
    console.log('Đã chuyển xuống khay hệ thống (góc phải thanh taskbar).');
    console.log(`Trình duyệt sẽ tự mở ${url} khi sẵn sàng. Bạn có thể đóng cửa sổ này.`);
    return;
  }

  runHere(argv);
}

function runHere(argv) {
  const child = spawn(process.execPath, [path.join(ROOT_DIR, 'src', 'server.js'), ...argv.filter((a) => a !== '--here' && a !== '--tray')], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
