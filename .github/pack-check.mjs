// 发布前最后一道：核对 `npm pack` 到底装了什么。
//
// 起因（2026-11-13）：README 三处教用户跑 `node tools/check-install.mjs`，
// 但 `package.json` 的 `files` 白名单里没有 `tools/`，装出去的人手里根本没有这个脚本。
// 这种错只有人记得手动跑 `npm pack --dry-run` 才看得见，所以放进 CI 变红。
//
// 跑法：node .github/pack-check.mjs   （零依赖，任意平台）
import { execFileSync } from 'node:child_process';

// Windows 上 npm 是 .cmd，Node 20+ 不许直接 spawn（EINVAL），经 cmd.exe 起一次。
// （不用 shell:true —— 那样会触发 DEP0190，而且没必要开一个 shell。）
const win = process.platform === 'win32';
const out = win
  ? execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm pack --dry-run --json'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  : execFileSync('npm', ['pack', '--dry-run', '--json'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
// npm 11 的 pack --json 输出数组；npm 12 改成以包名为键的对象。
const parsed = JSON.parse(out);
const info = Array.isArray(parsed) ? parsed[0] : parsed[Object.keys(parsed)[0]];
if (!info || !Array.isArray(info.files)) throw new Error('npm pack --json 的输出里没有 files');

const files = info.files.map((f) => String(f.path).replace(/\\/g, '/'));
const has = (p) => files.some((f) => f === p || f.startsWith(p));

// 包里必须有的：少一样，装上的人就少一块功能。
const REQUIRED = [
  'LICENSE',
  'README.md',
  'AGENTS.md',
  'CHANGELOG.md',
  'cordis.patch.yml',
  'lib/',
  'lib/host-compat/',
  'lib/memorymap-html.js',
  'lib/webui/server.js',
  'lib/webui/data.js',
  'lib/webui/settings-store.js',
  'lib/webui/config-view.js',
  'lib/webui/ui/index.html',
  'lib/webui/ui/app.js',
  'lib/webui/ui/app.css',
  'lib/webui/ui/icons.svg',
  'lib/webui/ui/settings-schema.js',
  'media/',
  'scripts/',
  'scripts/recover-update.mjs',
  'tools/',
  'tools/check-install.mjs',
  // 1.0.2 起文档随包发出：README 里教人打开 docs/，装到本机的人就得真有这几篇。
  'docs/',
  'docs/宿主适配与接线.md',
  // 1.1.8 起逐版发布说明搬进 docs/releases/，README 也指过去；包里必须有这一层和索引。
  'docs/releases/',
  'docs/releases/README.md',
  'docs/releases/CHANGELOG.md',
];

// 包里不该有的：测试、仓库维护者的东西。
// （docs/ 从 1.0.2 起进包，理由见上；README 仍然用 GitHub 绝对地址，npm 页面上也能点。）
// 前端分片（lib/client/*.js）只是 lib/client.js 的源码，包里已经有拼好的那份；
// 两份一起发等于把前端带两遍。两个拼接脚本离开分片也跑不了，跟着一起不进包。
const FORBIDDEN = ['test/', '.github/', 'SECURITY.md', 'CONTRIBUTING.md', 'RELEASE.md', 'scripts/check-host.mjs', 'scripts/check-host-runtime.mjs',
  'lib/client/', 'scripts/build-client.mjs', 'scripts/sync-pressure-formulas.mjs',
  'lib/memorymap-page.html', 'scripts/build-map-html.mjs',
  // 跑分是给改代码的人用的，还要仓库里的 test/fixtures 才跑得起来。
  'tools/bench.mjs', 'tools/bench/'];

const bad = [];
for (const p of REQUIRED) if (!has(p)) bad.push('缺了 ' + p);
// 浏览器那半边只认拼好的这一个文件：它一漏，装上的人打开设置页就是空白。
// 只查 `lib/` 目录在不在不够——白名单改细之后漏掉一个文件，测试和 CI 都看不出来。
if (!files.includes('lib/client.js')) bad.push('缺了 lib/client.js');
if (!files.some((f) => /^docs\/releases\/RELEASE-NOTES-[^/]+\.md$/.test(f))) bad.push('缺了 docs/releases/RELEASE-NOTES-*.md');
for (const p of FORBIDDEN) if (has(p)) bad.push('不该有 ' + p);

if (bad.length) {
  console.error('pack 内容不对：\n  - ' + bad.join('\n  - '));
  console.error('\n实际进入包的文件（前 40 个）：\n  ' + files.slice(0, 40).join('\n  '));
  console.error('\n修法：改 package.json 的 files 白名单，别在 CI 里放宽。');
  process.exit(1);
}

console.log(`pack OK：${files.length} 个文件，${(info.size / 1024 / 1024).toFixed(1)} MB（打包前 ${(info.unpackedSize / 1024 / 1024).toFixed(1)} MB）`);
