import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('公开入口清单在 package.json 与三份契约文档里都包含 ./adapters', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.exports && pkg.exports['./adapters'], 'package.json 缺 ./adapters 导出')
  const docs = [
    'docs/插件扩展与接入.md',
    'docs/外接扩展插件适配规则.md',
    'docs/记忆后端协议.md',
  ]
  for (const rel of docs) {
    const text = read(rel)
    assert.match(text, /`\.\/adapters`/, `${rel} 的 exports 清单漏了 ./adapters`)
  }
})

test('README_en 与 README 的宿主兼容口径一致，npm 安装提示不再与 EPERM 警告冲突', () => {
  const en = read('README_en.md')
  assert.match(en, /`>=0\.2\.0-rc\.1 <0\.4\.0`/)
  assert.match(en, /0\.3\.1/)
  assert.match(en, /0\.3\.0-rc\.2/)
  assert.match(en, /1\.3\.4/)
  assert.match(en, /0\.4\.0 release is still rejected/i)
  const zh = read('README.md')
  assert.match(zh, /升级、重装或替换已加载的版本前，请先退出 DSH/)
})

test('publish 工作流：测试与发布分 job，只有发布 job 拿 id-token，动作固定 SHA、npm 固定 11.5.1', () => {
  const yml = read('.github/workflows/publish.yml')
  assert.match(yml, /^  verify:/m)
  assert.match(yml, /^  publish:/m)
  assert.equal((yml.match(/id-token:\s*write/g) || []).length, 1, 'id-token: write 只能出现一次')
  const publishAt = yml.indexOf('\n  publish:')
  const idAt = yml.indexOf('id-token: write')
  assert.ok(publishAt > 0 && idAt > publishAt, 'id-token 必须在独立的 publish job 里')
  const verifyPart = yml.slice(0, publishAt)
  assert.ok(!/id-token:\s*write/.test(verifyPart), 'verify job 不能拿到 OIDC token')

  for (const line of yml.split('\n').filter((l) => /^\s*-?\s*uses:/.test(l))) {
    assert.match(line, /uses:\s*actions\/[\w-]+@[0-9a-f]{40}\s+# v\d+/, `动作没有固定到 commit SHA：${line.trim()}`)
  }
  assert.match(yml, /npm@11\.5\.1/)
  assert.ok(!/^\s*run:.*npm@latest/m.test(yml), '带 token 的 job 不能跑 npm@latest')
  assert.ok(!/actions\/checkout@v5\b/.test(yml))
  assert.match(yml, /npm publish \.\/dist\/\*\.tgz --access public --provenance --registry=https:\/\/registry\.npmjs\.org\//)
})
