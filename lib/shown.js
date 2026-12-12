// 同一句话 24 小时内不再递第二次（2026-12-12，用户 m11329）。
//
// 为什么单独一份而不是并进 match.js：那份管的是「材料对 + 冷却 3 天」，
// 键是 materialId；这里管的是「这句话本身」，跨判断/规矩/立场三类共用，
// 键只能是归一化后的原文。两套配额混在一起，会让一条判断把当天材料额度吃掉。
//
// 只记一行 meta（cueshown:<时间> <类> <哈希>），不建新文件；events.jsonl
// 仍然只追加。重启后由 seedShown 从事件流重建，内存丢了也不影响判断。
import { appendEvent } from './store.js';

export const SHOWN_TTL_MS = 24 * 60 * 60 * 1000;

const shown = new Map(); // hash -> 最近一次出现的时间（ms）

/** 归一化只收空白差异；引号/标点保留，避免把两句不同的话并成一句。 */
export function shownKey(text) {
  const s = String(text ?? '').replace(/\s+/gu, ' ').trim();
  if (!s) return '';
  // djb2：32 位足够区分她自己的句子；这里不是安全哈希。
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** 轮末按事件流重建；调用方传的是本轮结算后的事件，先 seed 再写本轮，避免自己盖掉自己。 */
export function seedShown(events = [], now = Date.now()) {
  shown.clear();
  const list = Array.isArray(events) ? events : (Array.isArray(events?.events) ? events.events : []);
  for (const ev of list) {
    if (ev?.type !== 'meta') continue;
    const text = String(ev.text ?? '');
    if (!text.startsWith('cueshown:')) continue;
    const parts = text.split(' ');
    const at = Date.parse(parts[0]?.slice('cueshown:'.length) ?? '');
    const hash = parts[parts.length - 1] ?? '';
    if (!Number.isFinite(at) || !/^[0-9a-f]{8}$/u.test(hash)) continue;
    if (now - at < 0 || now - at > SHOWN_TTL_MS) continue;
    const prev = shown.get(hash) ?? 0;
    if (at > prev) shown.set(hash, at);
  }
}

/** 只看不写：返回 true 表示 24h 内递过同一句。 */
export function recentlyShown(text, now = Date.now()) {
  const key = shownKey(text);
  if (!key) return false;
  const at = shown.get(key);
  if (at === undefined) return false;
  if (now - at > SHOWN_TTL_MS || now < at) {
    shown.delete(key);
    return false;
  }
  return true;
}

/** 记一笔；写盘失败只记内存，不让一次注入失败把整轮结算拖红。 */
export async function markShown({ root = '', text = '', kind = 'cue', now = Date.now() } = {}) {
  const key = shownKey(text);
  if (!key) return false;
  shown.set(key, now);
  if (!root) return true;
  try {
    await appendEvent(
      { type: 'meta', text: `cueshown:${new Date(now).toISOString()} ${String(kind || 'cue')} ${key}` },
      { source: 'system' },
      root,
    );
    return true;
  } catch {
    return false;
  }
}

/** 只给测试/换房用；正常流程由 seedShown 负责。 */
export function resetShown() {
  shown.clear();
}
