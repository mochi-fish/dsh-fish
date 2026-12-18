// @ts-check
/**
 * daykey.js —— 本地自然日/展示日期的唯一入口（2026-12-18 审计 G33 O-08）
 *
 * 历史上 dayOf/dayKey/localDayKey 有 11 份，时区口径不一。这里收拢「进程本地时区」
 * 的纯函数；需要配置时区的 `dateKey(d, timeZone)` 仍留在 `settings.js`（它依赖
 * validTimeZone/zonedParts，daykey 不反向 import settings，避免成环）。
 *
 * 两类语义分开，不混用：
 *   - localDayKey(ms)：derive 的缓存键口径，不补零（`2026-12-7`），无效返回 ''；
 *   - localDateKey(ms)：展示/落盘口径，补零（`2026-12-07`），无效返回 ''。
 * 都按进程本地时区自然日。growthDay() 是滚动 24 小时的另一套语义，留在 derive.js。
 */

/**
 * @param {unknown} ms
 * @returns {Date | null}
 */
function toDate(ms) {
  if (ms instanceof Date) return Number.isFinite(ms.getTime()) ? ms : null
  const d = new Date(Number(ms))
  return Number.isFinite(d.getTime()) ? d : null
}

/**
 * derive 的本地自然日键：不补零，`ms` 为 0/空/无效时返回 ''。
 * @param {unknown} ms
 * @returns {string}
 */
export function localDayKey(ms) {
  if (!ms) return ''
  const d = toDate(ms)
  if (!d) return ''
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

/**
 * 补零的本地日期键 `YYYY-MM-DD`；无效返回 ''。
 * @param {unknown} ms
 * @returns {string}
 */
export function localDateKey(ms) {
  const d = toDate(ms)
  if (!d) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * 「M 月 D 日」展示标签；无效返回 ''。
 * @param {unknown} ms
 * @returns {string}
 */
export function monthDayLabel(ms) {
  const d = toDate(ms)
  if (!d) return ''
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`
}

/**
 * 从 ISO 日期串里取 `YYYY-MM`；认不出返回 ''。
 * @param {unknown} iso
 * @returns {string}
 */
export function yearMonthOf(iso) {
  const m = String(iso ?? '').match(/^\d{4}-(\d{2})-(\d{2})/)
  return m ? `${String(iso ?? '').slice(0, 4)}-${m[1]}` : ''
}

/**
 * 从 ISO 日期串里取补零的 `MM-DD`（不含年/日）；认不出返回 ''。
 * @param {unknown} iso
 * @returns {string}
 */
export function monthDayOf(iso) {
  const m = String(iso ?? '').match(/^\d{4}-(\d{2})-(\d{2})/)
  return m ? `${m[1]}-${m[2]}` : ''
}
