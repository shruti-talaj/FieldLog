/**
 * FieldLog development launcher.
 * Run with Node directly to work across PowerShell, Command Prompt and Unix shells.
 * The committed lockfile is the source of truth for reproducible dependencies.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const lockfile = path.join(root, 'package-lock.json');
const modules = path.join(root, 'node_modules');
const expoCli = path.join(modules, 'expo', 'bin', 'cli');
const stamp = path.join(modules, '.fieldlog-lock.sha256');
const args = process.argv.slice(2);
const allowed = new Set(['--web', '--android', '--ios', '--clear']);

function fail(message, code = 1) {
  console.error('[FieldLog] ' + message);
  process.exit(code);
}

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    env: process.env,
    stdio: 'inherit'
  });
  if (result.error) fail(result.error.message);
  if (result.signal === 'SIGINT') process.exit(130);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (args.includes('--help') || args.includes('-h')) {
  console.log('FieldLog — one-command development launcher');
  console.log('Usage: node scripts/run.cjs [--web | --android | --ios] [--clear]');
  console.log('Installs locked dependencies when needed, then starts Expo.');
  process.exit(0);
}

if (args.some(arg => !allowed.has(arg)) ||
    args.filter(arg => ['--web', '--android', '--ios'].includes(arg)).length > 1) {
  fail('Choose at most one platform: --web, --android or --ios. Use --help for details.');
}

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  fail('Node.js 22.13 or later is required. Current: ' + process.version);
}
if (!fs.existsSync(lockfile)) fail('package-lock.json is missing. Use the complete project folder.');

const expectedHash = crypto.createHash('sha256').update(fs.readFileSync(lockfile)).digest('hex');
let installedHash = '';
try { installedHash = fs.readFileSync(stamp, 'utf8').trim(); } catch { /* First run. */ }

if (!fs.existsSync(expoCli) || installedHash !== expectedHash) {
  console.log('[FieldLog] Installing dependencies from package-lock.json…');
  // npm.cmd is a Windows batch file; invoke it through cmd.exe. No PowerShell
  // execution policy changes or caller-supplied shell arguments are required.
  if (process.platform === 'win32') {
    run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm.cmd ci --no-fund']);
  } else {
    run('npm', ['ci', '--no-fund']);
  }
  fs.writeFileSync(stamp, expectedHash + '\n', 'utf8');
}

if (!fs.existsSync(expoCli)) fail('Expo CLI was not installed. Re-run the launcher.');
console.log('[FieldLog] Starting Expo' + (args.length ? ' ' + args.join(' ') : '') + '…');
run(process.execPath, [expoCli, 'start', ...args]);
