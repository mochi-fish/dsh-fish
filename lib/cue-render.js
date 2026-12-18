// 只把选中的线索写成提示。这里不读会话、不选候选，也不结算冷却。
import { dateKey } from './settings.js'
import { fillOwner } from './pronoun.js'

const OLD_TEXT_MAX = 80

/** 出处只写房间，不写会话 id；老数据没有 scene 的按书房读（只有群聊/外客会落 scene）。 */
function sceneLabel(scene) {
  const s = String(scene ?? '')
  if (s === 'group') return '群聊'
  if (s === 'private') return '私聊'
  return '书房'
}

/** 摆出来的那一行。三种东西三种口气，别混成一句话。timeZone 只影响日期怎么显示。 */
export function renderPick(pick, timeZone = '') {
  const said = String(pick?.text ?? '').trim()
  if (!said) return ''
  const clipped = [...said].length > OLD_TEXT_MAX
    ? `${[...said].slice(0, OLD_TEXT_MAX).join('')}…`
    : said
  const at = Number(pick.at ?? 0)
  // 日期给全年份：跨年翻旧话只看 MM-DD 会误读（2026-12-12，用户 m11329）。
  const when = at > 0 ? dateKey(new Date(at), timeZone) : ''
  if (pick.kind === 'anaphora') {
    const stamp = when ? `（${when}）` : ''
    return fillOwner(`- 你最近记挂过：「${clipped}」${stamp}——不一定指眼前这件，对得上再翻 her_note 或 her_recall 核对；这段只是片段。`)
  }
  const where = sceneLabel(pick.scene)
  const meta = [when, where].filter(Boolean).join('，')
  const stamp = meta ? `（${meta}）` : ''
  if (pick.kind === 'rule') {
    // 规矩不是「旧话」：它是她现在就认的那条线，所以不给她「不代表现在也这么想」。
    return fillOwner(`- 这是你自己定下的规矩：「${clipped}」${stamp}。跟眼前这件事对得上就按它来；对不上，按眼前的事。这段只是片段，不是全文。`)
  }
  if (pick.kind === 'stance') {
    return fillOwner(`- 这类事上你站住过：「${clipped}」${stamp}。要是这条还算数，就按它来；不算数了，就照眼前的事。这段只是片段，不是全文。`)
  }
  return fillOwner(`- 你以前说过：「${clipped}」${stamp}。这是当时的一段，不是全文；不代表现在也这么想，要原文用 her_recall 翻。`)
}

export function renderCue(pick, timeZone = '') {
  const bullet = renderPick(pick, timeZone)
  return bullet ? ['## 这一句碰到的旧话', bullet].join('\n') : ''
}

function loopStamp(at, timeZone = '') {
  const when = Number(at) > 0 ? dateKey(new Date(Number(at)), timeZone) : ''
  return when ? `（${when}，只是一段）` : '（只是一段）'
}

export function renderTurn(best, pick, timeZone = '') {
  const lines = []
  if (best) lines.push(`- 你之前记着：「${best.loop}」${loopStamp(best.loopAt ?? best.at, timeZone)}——这句话碰到了它。要不要接着想，你自己看。`)
  if (pick) lines.push(renderPick(pick, timeZone))
  return lines.length ? fillOwner(['## 这一句碰到的旧东西', ...lines].join('\n')) : ''
}

export function renderMaterial(best, timeZone = '') {
  return fillOwner(`\n\n（这段碰到了你之前记着的一件事：「${best.loop}」${loopStamp(best.loopAt, timeZone)}——要不要接着想，你自己看。）`)
}
