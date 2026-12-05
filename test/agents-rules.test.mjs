/**
 * AGENTS.md 里机器查得了的几条「不能做什么」，搬到这里当测试（2026-12-05）。
 *
 * 以前它们只写在 AGENTS.md / CONTRIBUTING.md / PR 模板里，靠人（或 AI）读到、记住。
 * 现在失败信息就是规则本身：红了照着改，不用回去翻文档。
 * 已经有别的测试守着的（toolmap、p5、principle-zoom、client 的包名比对、build-client --check……）不在这里重复。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULTS } from '../lib/settings.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))

function* walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) yield* walk(p)
    else yield p
  }
}

test('零依赖：dependencies / peerDependencies / devDependencies 三个都是 {}', () => {
  for (const k of ['dependencies', 'peerDependencies', 'devDependencies']) {
    assert.deepEqual(
      pkg[k] ?? {},
      {},
      `package.json 的 ${k} 必须是空的。DSH 插件多挂一个包，可能把宿主在用的旧核心包拖进依赖树，装完重启宿主直接崩。` +
        '需要 HTTP 用内置 fetch，签名用 crypto，解压用 zlib，子进程用 child_process；类型检查走 JSDoc + jsconfig.json，CI 临时拉 tsc。',
    )
  }
})

test('测试只用 node 内置模块（node:test + node:assert），不引测试框架或第三方包', () => {
  // 只认真正的 import 语句（行首的 import / export … from、多行 import 收尾的 `} from`、行首副作用 import）
  // 和代码里的 import()/require()；字符串里出现「import」这个词（比如路由 '/import'）不算。
  const IMPORT_RES = [
    /^\s*(?:import|export)\b[^'"\n;]*?\bfrom\s*(['"])([^'"\n]+)\1/gm,
    /^\s*\}\s*from\s*(['"])([^'"\n]+)\1/gm,
    /^\s*import\s*(['"])([^'"\n]+)\1/gm,
    /(?<![\w$.'"/])(?:import|require)\(\s*(['"])([^'"\n]+)\1\s*\)/g,
  ]
  const bad = []
  for (const dir of ['test', 'test-support']) {
    const abs = path.join(ROOT, dir)
    if (!fs.existsSync(abs)) continue
    for (const file of walk(abs)) {
      if (!/\.(mjs|cjs|js)$/.test(file)) continue
      const src = fs.readFileSync(file, 'utf8')
      for (const re of IMPORT_RES) {
        for (const m of src.matchAll(re)) {
          const spec = m[2]
          if (spec.startsWith('node:') || spec.startsWith('.') || spec.startsWith('/')) continue
          bad.push(`${path.relative(ROOT, file)} → ${spec}`)
        }
      }
    }
  }
  assert.deepEqual(
    bad,
    [],
    '测试文件只能 import node: 内置模块或仓库里的相对路径（node:test + node:assert，不引测试框架）。' +
      '内置模块要写 node: 前缀；第三方包会破坏零依赖。',
  )
})

test('cordis.patch.yml：id 保持短名 dsh-fish，name 写 package.json 的全名', () => {
  const yml = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8')
  const ids = [...yml.matchAll(/^\s*-\s*id:\s*['"]?([^'"\s#]+)/gm)].map((m) => m[1])
  const names = [...yml.matchAll(/^\s*name:\s*['"]?([^'"\s#]+)/gm)].map((m) => m[1])
  assert.deepEqual(ids, ['dsh-fish'], 'id 必须是短名 dsh-fish：id 变了，client bundle 的 URL 跟着对不上')
  assert.deepEqual(
    names,
    [pkg.name],
    `name 必须等于 package.json 的 name（${pkg.name}）：写短名会 import 失败、直接崩在 web boot`,
  )
})

test('私人插件不写进本仓库：根目录和 lib/ 下没有 plugin/、user-plugins/、extras/ 这类目录', () => {
  const FORBIDDEN = ['plugin', 'plugins', 'user-plugins', 'user_plugins', 'extras', 'extra', 'private', 'custom']
  const hits = []
  for (const base of ['.', 'lib']) {
    for (const name of FORBIDDEN) {
      const p = path.join(ROOT, base, name)
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) hits.push(path.join(base, name))
    }
  }
  assert.deepEqual(
    hits,
    [],
    '只属于自己那条鱼的工具不进这个仓库：lib/ 跟着 npm 包整包替换，别的目录进不了 package.json 的 files 白名单，还会被算进 node --test 的绿线。' +
      '正确位置是仓库外面的普通 DSH 插件（inject = [\'tools\'] + ctx.tools.register()），' +
      '用 dsh plugin --profile <profile> add "link:<目录>" 装，再把工具名写进 config.tools.allow（README「想给她加一件只属于你的工具」）。',
  )
})

test('没有人格旋钮：配置默认值和 /config 白名单里没有指向「她是什么样的人」的键', () => {
  // 设置页只放生长环境（几点醒、醒几次、刷不刷 B 站……）。人格只能通过事件长出来。
  const PERSONA_KNOB = /persona|personality|character|affection|intimacy|favou?rab|mood|emotion|temper|seed|好感|亲密|性格|人设|情绪/i
  // 功能开关不算旋钮：一组里只有一个布尔的 enabled（开不开她自己用的那样工具，比如 1.2.0 的 mood、scene），
  // 不给她定性子。组里一旦多出别的值（强度、默认心情、性格分……）就照样算旋钮。
  const switchOnly = (v) => !!v && typeof v === 'object' && !Array.isArray(v) &&
    Object.keys(v).length === 1 && typeof v.enabled === 'boolean'
  const at = (k) => k.split('.').reduce((o, x) => (o == null ? undefined : o[x]), DEFAULTS)
  const isSwitch = (k) => switchOnly(at(k)) || (k.endsWith('.enabled') && switchOnly(at(k.slice(0, -'.enabled'.length))))
  const keys = []
  ;(function collect(obj, prefix) {
    for (const [k, v] of Object.entries(obj)) {
      const kp = prefix ? `${prefix}.${k}` : k
      keys.push(kp)
      if (v && typeof v === 'object' && !Array.isArray(v)) collect(v, kp)
    }
  })(DEFAULTS, '')
  const msg =
    '加了之后用户能直接指定她是什么样的人，就是错的：没有性格滑条、好感度、亲密度、人设输入框、情绪标签。' +
    '导入别人养过的那一位只走 /import 写 seed（事件流里的事实），不进配置。'
  assert.deepEqual(keys.filter((k) => PERSONA_KNOB.test(k) && !isSwitch(k)), [], `配置默认值里出现了人格旋钮。${msg}`)

  const server = fs.readFileSync(path.join(ROOT, 'lib', 'observe-config.js'), 'utf8')
  const m = server.match(/const allowed = \[([^\]]+)\]/)
  assert.ok(m, 'lib/observe-config.js 里找不到 /config 的 allowed 白名单（改了写法就同步改这条测试）')
  const allowed = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])
  assert.ok(allowed.length > 10, '/config 白名单解析出来太少，正则多半没对上')
  assert.deepEqual(allowed.filter((k) => PERSONA_KNOB.test(k) && !isSwitch(k)), [], `/config 白名单放进了人格类的键。${msg}`)
})

test('私人插件不进仓库：顶层没有 plugin/、plugins/、user-plugins/、extras/ 这类目录', () => {
  const bad = fs
    .readdirSync(ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^(?:plugins?|user-plugins?|extras?)$/i.test(e.name))
    .map((e) => e.name)
  assert.deepEqual(
    bad,
    [],
    '只属于自己那条鱼的工具做成仓库外面的普通 DSH 插件（inject = [\'tools\'] + ctx.tools.register()），' +
      '用 dsh plugin add "link:<目录>" 装上、工具名写进 config.tools.allow；lib/ 跟着 npm 包走，升级时整包替换。',
  )
})
