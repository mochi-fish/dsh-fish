// @ts-check
/**
 * 浏览器与服务端共用的环境字段白名单。范围与 settings.js 保持一致。
 * 身份、凭据和人格结果不进入表单；保存仅接受已登记的点路径。
 */

/**
 * @typedef {{ path: string, label: string, hint?: string,
 *   type: 'number'|'toggle'|'select'|'time'|'text'|'list'|'windows',
 *   min?: number, max?: number, step?: number, unit?: string,
 *   options?: ({ value: string|number, label: string })[],
 *   placeholder?: string, wide?: boolean, confirm?: boolean }} Field
 * @typedef {{ id: string, title: string, note?: string, fields: Field[] }} Group
 */

/** @type {Group[]} */
export const SETTINGS_GROUPS = [
  {
    id: 'growth',
    title: '成长与作息',
    note: '成长周期调整后，阶段按新周期重新计算。',
    fields: [
      { path: 'growthDays', label: '成长周期', type: 'number', min: 7, max: 180, unit: '天', hint: '四个阶段的时间基准；延长周期可能降低当前阶段。' },
      { path: 'absenceAfterDays', label: '冷落天数', type: 'number', min: 1, max: 30, unit: '天', hint: '你多少天不出现才算冷落。' },
      { path: 'wakesPerDay', label: '每天定时醒几次', type: 'number', min: 0, max: 12, unit: '次', hint: '0 = 只在你找她时才在。' },
      { path: 'windows', label: '醒着的时间段', type: 'windows', hint: '最多 4 段；每段写开始和结束（HH:MM）。' },
      { path: 'daily.events', label: '每天几张事件卡', type: 'number', min: 0, max: 12, unit: '张' },
      { path: 'daily.questions', label: '每天问题卡数', type: 'select', options: [0, 1, 2, 3, 4, 5, 6].map((n) => ({ value: n, label: String(n) })), unit: '张' },
      { path: 'daily.quietMin', label: '对话停下来多久才叫醒', type: 'number', min: 0, max: 60, unit: '分钟', hint: '0 = 不拦。' },
    ],
  },
  {
    id: 'memory',
    title: '说话与记忆',
    note: '身份段的字数预算与每轮摆几条判断。调大更贵，但不容易挤掉旧材料。',
    fields: [
      { path: 'chat.rotateAfter', label: '聊满多少轮换新会话', type: 'number', min: 0, max: 500, unit: '轮', hint: '0 = 永不换。换房会等一次停顿。' },
      { path: 'chat.carry', label: '换新会话时最多带几轮原话', type: 'number', min: 0, max: 20, unit: '轮', hint: '0 = 不带；1 只带刚才，2–3 再往前补；4 起固定摆 8～9 槽：刚才 1 轮 + 我做到哪 3 条 + 对话 3 条（你 2、群友 1）+ 还挂着 2 条，还有余量再往前找原话。整页最多 2000 字，短句多带、长句少带。' },
      { path: 'chat.replyChars', label: '一轮最多写多少字', type: 'number', min: 0, max: 2000, unit: '字', hint: '0 = 不限，也不在提示词里提长度。' },
      { path: 'memory.docBudget', label: '身份段字数', type: 'number', min: 1800, max: 8000, step: 100, unit: '字', hint: '管「你是谁、这些天、判断、认识的人」这部分的字数，不含工具说明和固定尾段。默认 3800：现在约用 3300，留 400–500 给新判断；超了先省次要段，不删事件。1800 会丢段，8000 以上只是多付 token。' },
      { path: 'memory.beliefsShown', label: '眼前的判断条数', type: 'number', min: 1, max: 8, unit: '条' },
      { path: 'memory.hearEvery', label: '记你原话的间隔', type: 'number', min: 0, max: 50, unit: '轮', hint: '0 = 不记。' },
      { path: 'memory.echo', label: '摆一句她最近说过的话', type: 'toggle' },
      { path: 'memory.prefetch', label: '每轮先翻一遍日常记忆', type: 'toggle', hint: '翻到相关的会作为一条资料消息摆在当前这轮后面；它会写进会话日志。关掉就只在她主动调 her_recall 时翻。' },
      { path: 'soul.enabled', label: '连续记忆（只读）', type: 'toggle', hint: '打开后多一个 her_soul：长间隔时她自己看一眼「站住什么、最近怎么看、下次先接什么」。只读，不进身份段。' },
      { path: 'mood.enabled', label: '记心情（跟着日记）', type: 'toggle', hint: '打开后写日记时可以多带一个主类：怕 / 想要 / 气 / 羞 / 松 / 说不清。不进判断、不进身份段；一天最多一条。默认关。' },
      { path: 'scene.enabled', label: '留一瞬的画面', type: 'toggle', hint: '打开后多一个 her_scene：一个物件、一句原话、一个动作，30–80 字。不进判断、默认不混进回忆。默认关。' },
      { path: 'archive.enabled', label: '对话原文档案', type: 'toggle', hint: '打开后每一轮对话原文都另存一份只读档案（包括当前这一间），多一个 her_archive。它不写判断、不进身份段；关着时不记录，已有档案仍可查。这是聊天记录，不是人物记忆；要认人用「认识群聊里的人」。档案在本机数据文件夹的 archive/ 下（通常是 ~/.dsh-fish/archive/），只增不删，会越来越大。和「记你原话的间隔」有重叠：后者是把原话抽样进事件流、她平时回忆可能用到；档案是事后查全文。想全量原文可查又不重复，把间隔设为 0；不开档案、只想让她当轮回想，就调间隔。默认关。' },
      { path: 'shelf.enabled', label: '她的书架', type: 'toggle', hint: '打开后多一个 her_shelf：只收你在会话里这一轮递给她的 txt（拖入、选择文件或 @ 路径都算），原文按书签续读，不摘要、不改写，还能按原句标位置、记旁注和退书。关着时工具和提示词里都不出现。默认关。' },
      { path: 'archive.provider', label: '原文从哪儿来', type: 'select', options: [
        { value: 'auto', label: '自动（推荐）' },
        { value: 'native', label: '只用本地' },
        { value: 'trillion', label: '用 trillion' },
      ], hint: '自动：本机没检测到 trillion 时写本地；检测到会先停写，等你在下面「检测到 trillion 时」选一种，没选之前不写。只用本地：不管有没有 trillion，原文都写在本机 archive/。用 trillion：不写本机，读 trillion 的只读原文账本；需要本机 trillion 代理在跑，且只分「她/不是她」，按名字或场合筛时请切回本地。' },
      { path: 'archive.trillionChoice', label: '检测到 trillion 时', type: 'select', options: [
        { value: 'unset', label: '还没选（先停写，等选择）' },
        { value: 'local', label: '先用本地（推荐）' },
        { value: 'trillion', label: '只用 trillion' },
        { value: 'both', label: '两个都用（接受重复）' },
      ], hint: '只在检测到 trillion 时生效。选「只用 trillion」需要本机代理在跑；它只分「她/不是她」，不能按名字、主人或场合筛。选「两个都用」时本地照写，trillion 的账本另存一份，不会自动把两边合并；要按人筛仍用本地。' },
      { path: 'archive.includeGroup', label: '群聊房也存原文', type: 'toggle', hint: '默认不记群房；打开后群聊房的逐轮原文也会进档案（这是聊天记录，不是人物记忆）。凭据会先抹掉；群友的话会一起留在本机，撤回不了，只停新的。' },
      { path: 'archive.oldImportAsDesk', label: '旧房默认按书房导入', type: 'toggle', hint: '旧会话没有来源信息时，导入按书房算（她的话算对你说）。旧群房也没有来源，打开后群友的话会被当成你说的；确认这批全是书房再开。默认关，导入时也可以逐个指定来源。' },
      { path: 'memory.sleepEveryDays', label: '每隔几天回头想一次', type: 'number', min: 0, max: 60, unit: '天', hint: '0 = 不主动想。' },
      { path: 'memory.sleepKeep', label: '总共留几条自述', type: 'number', min: 0, max: 100, unit: '条' },
      { path: 'memory.selfWake', label: '空醒时自己找点事做', type: 'toggle' },
    ],
  },
  {
    id: 'proactive',
    title: '主动',
    note: '频率是上限，不是行为要求：到上限就闭嘴，没到也不保证一定开口。',
    fields: [
      { path: 'proactive.enabled', label: '允许她主动开口', type: 'toggle' },
      { path: 'proactive.maxPerDay', label: '每天最多搭话', type: 'number', min: 0, max: 12, unit: '次' },
      { path: 'proactive.quietMinutes', label: '安静多久才搭话', type: 'number', min: 10, max: 1440, unit: '分钟' },
      { path: 'proactive.foldSilent', label: '折叠没开口的轮', type: 'toggle' },
      { path: 'proactive.idleCountsSeen', label: '你来过也算打破安静', type: 'toggle' },
      { path: 'proactive.allowDoing', label: '允许她自己动手做一件事', type: 'toggle' },
      { path: 'proactive.interestGate', label: '让兴趣也能起一轮', type: 'toggle' },
      { path: 'proactive.consumePerDay', label: '消耗类一天最多', type: 'number', min: 0, max: 20, unit: '次' },
      { path: 'proactive.consumePerWeek', label: '消耗类一周最多', type: 'number', min: 0, max: 100, unit: '次', hint: '0 = 不限。' },
      { path: 'proactive.sendTools', label: '发话工具', type: 'list', placeholder: '用逗号分隔；留空 = 只认正文', wide: true, hint: '只有这些工具调成功才算她开了口。' },
      { path: 'drive.enabled', label: '让她自己攒这股劲', type: 'toggle' },
      { path: 'interest.enabled', label: '醒来时把兴趣摆出来', type: 'toggle' },
      { path: 'cue.enabled', label: '线索总开关', type: 'toggle', hint: '关掉后暂停下面三种提示，保留各项选择。' },
      { path: 'cue.judge', label: '聊天时提示旧话', type: 'toggle', hint: '提到相关话题时，给她看一句以前的判断、规矩或立场。' },
      { path: 'cue.flash', label: '聊天时提示未了事项', type: 'toggle', hint: '提醒她想起相关的便条、约定或问题。' },
      { path: 'cue.material', label: '读材料时提示未了事项', type: 'toggle', hint: '读到相关字幕时，在末尾附上她还记挂的事。' },
      { path: 'cue.withExternalMemory', label: '接入外部记忆后仍提示旧判断', type: 'toggle', hint: '默认关闭。需要同时开启「聊天时提示旧话」。暂停日常记忆时不提示旧判断。' },
      { path: 'dream.enabled', label: '允许她记梦', type: 'toggle' },
    ],
  },
  {
    id: 'diary',
    title: '日记与作品',
    note: '日记默认不给你看；打开可见只是让你读，不改她写什么。',
    fields: [
      { path: 'diary.enabled', label: '写日记', type: 'toggle' },
      { path: 'diary.visible', label: '让我看日记', type: 'toggle' },
      { path: 'diary.keepDays', label: '日记留多久', type: 'select', unit: '天', options: [
        { value: 0, label: '永久保留' }, { value: 7, label: '7 天' }, { value: 30, label: '30 天' },
        { value: 90, label: '90 天' }, { value: 180, label: '180 天' }, { value: 365, label: '1 年' },
        { value: 3650, label: '10 年' },
      ] },
      { path: 'works.versionsPerDay', label: '作品一天最多几版', type: 'number', min: 1, max: 20, unit: '版' },
      { path: 'works.keepVersions', label: '保留每一版', type: 'toggle', hint: '关掉后改版会覆盖上一版（文件也删掉）。' },
      { path: 'notify.enabled', label: '她说话时在系统里提醒我', type: 'toggle' },
    ],
  },
  {
    id: 'bili',
    title: '上网与看视频',
    note: '关掉总闸 = 彻底断网；单项开关只管一块。已经记下的东西一条不删。',
    fields: [
      { path: 'bili.enabled', label: '允许她上网（B 站）', type: 'toggle' },
      { path: 'bili.sub', label: '允许读字幕', type: 'toggle' },
      { path: 'bili.read', label: '一次读多少字幕', type: 'select', options: [
        { value: 'page', label: '一页（约 2800 字）' }, { value: 'whole', label: '整条（上限 3 万字）' },
      ] },
      { path: 'bili.minIntervalMs', label: '两次请求最少隔多久', type: 'number', min: 200, max: 120000, step: 100, unit: '毫秒' },
      { path: 'bili.jitterMs', label: '随机多等', type: 'number', min: 0, max: 60000, step: 100, unit: '毫秒' },
      { path: 'browse.enabled', label: '按时间自动替她逛一圈', type: 'toggle' },
      { path: 'browse.perDay', label: '每天最多刷几次', type: 'number', min: 0, max: 10, unit: '次' },
      { path: 'browse.topN', label: '每次翻几条', type: 'number', min: 1, max: 20, unit: '条' },
      { path: 'browse.deepRead', label: '每条读几条热评', type: 'number', min: 0, max: 20, unit: '条' },
      { path: 'browse.danmaku', label: '每条读几条弹幕', type: 'number', min: 0, max: 30, unit: '条' },
      { path: 'browse.voices', label: '记下评论区的一句话', type: 'toggle' },
      { path: 'video.enabled', label: '允许看视频画面', type: 'toggle' },
      { path: 'video.perDay', label: '每天看几条画面', type: 'number', min: 0, max: 6, unit: '条' },
      { path: 'video.frames', label: '每条取几帧', type: 'number', min: 4, max: 30, unit: '帧' },
      { path: 'avoid.keywords', label: '屏蔽关键词', type: 'list', placeholder: '用逗号分隔', wide: true },
      { path: 'avoid.upMids', label: 'UP 主黑名单', type: 'list', placeholder: 'mid，用逗号分隔', wide: true },
      { path: 'avoid.minDuration', label: '最短时长', type: 'number', min: 0, max: 3600, unit: '秒' },
    ],
  },
  {
    id: 'comment',
    title: '评论区与 @',
    note: '评论与回复会发布到登录的 B 站账号。发言默认关闭，接收 @ 独立配置。',
    fields: [
      { path: 'comment.enabled', label: '允许在评论区说话', type: 'toggle' },
      { path: 'comment.perDay', label: '每天评论几条', type: 'number', min: 0, max: 10, unit: '条' },
      { path: 'comment.replyPerDay', label: '每天回复几条', type: 'number', min: 0, max: 10, unit: '条' },
      { path: 'comment.replyToReplies', label: '允许回复别人', type: 'toggle' },
      { path: 'comment.scanEveryMin', label: '查回复间隔', type: 'select', unit: '分钟', options: [5, 10, 15, 30, 60, 120, 360, 720].map((n) => ({ value: n, label: String(n) })) },
      { path: 'comment.atOwner', label: '评论开头 @ 你', type: 'toggle', hint: '需要先在 DSH 侧栏的「大肥鱼」里填 B 站昵称。' },
      { path: 'at.enabled', label: '收 B 站 @', type: 'toggle' },
      { path: 'at.scanEveryMin', label: '查看 @ 间隔', type: 'select', unit: '分钟', options: [1, 2, 5, 10, 15, 30, 60].map((n) => ({ value: n, label: String(n) })) },
      { path: 'at.perDayMax', label: '每天最多递几条 @', type: 'number', min: 0, max: 100, unit: '条' },
      { path: 'at.others', label: '非你本人的 @ 也递', type: 'toggle' },
      { path: 'at.ownerWake', label: '你 @ 她时当场叫醒', type: 'toggle' },
    ],
  },
  {
    id: 'rooms',
    title: '认识群聊里的人',
    note: '只记认人的凭据：她跟谁说过话、谁对她说过什么；不是聊天记录。要存群聊全文，去「说话与记忆」的「对话原文档案」。',
    fields: [
      { path: 'rooms.groupRotateDays', label: '群房用满几天换新', type: 'number', min: 0, max: 365, unit: '天', hint: '0 = 不轮换。' },
      { path: 'people.others.enabled', label: '记下她跟群友说过的话', type: 'toggle', hint: '只留她跟群友说过的一句凭据（每天最多 8 条、每条 300 字、同一个人一天一条），用来认人；不会把整段群聊存下来。要存原文，去「对话原文档案」。关掉后身份文档里只看得到你，已经记下的不删，她自己记下的名单照旧还在，重新打开都会回来。' },
      { path: 'people.others.rememberOthers', label: '记下群友说过的话', type: 'toggle', confirm: true, hint: '只留群友对她说过的一句凭据（每天最多 5 条、每条 160 字、同一个人一天一条），用来认人；不是聊天记录，也不进判断。要存原文，去「对话原文档案」。写进去撤不回来，默认关；关掉只停以后的新凭据，已经记下的不删。' },
      { path: 'people.others.perDayMax', label: '一天最多记几条', type: 'number', min: 1, max: 50, unit: '条' },
      { path: 'people.others.charMax', label: '一条最多几字', type: 'number', min: 50, max: 2000, unit: '字' },
      { path: 'people.others.perPersonPerDay', label: '同一个人一天几条', type: 'number', min: 1, max: 10, unit: '条' },
    ],
  },
  {
    id: 'tools',
    title: '工具白名单',
    note: '只做加法：放行后身份文档会念给她听。缩小白名单需要二次确认。',
    fields: [
      { path: 'tools.restrict', label: '收窄她的工具面', type: 'toggle' },
      { path: 'tools.fromPlugins', label: '插件报上来的工具自动放行', type: 'toggle', hint: '默认关。只对专门对接过「报名」的插件生效：插件要自己说明哪几件工具是给她用的；没对接的插件装上也不会自动加进来，仍要在下方白名单里手填。打开后，报上来的工具当场放行；能跑命令、改文件、装插件、派活的工具谁报都不放。关掉只是回到「只看下方白名单」，不是关闭上面的「收窄她的工具面」；想让所有工具都可用，得关上面那颗。' },
      { path: 'tools.allow', label: '额外放行的工具名', type: 'list', wide: true, placeholder: '逗号分隔，例如 qq_send_message', hint: '拼错的名字会被挡回；真删名字要多确认一次。' },
    ],
  },
  {
    id: 'backup',
    title: '备份与桥接',
    note: '备份默认一天一份；桥接投递口默认关，开了等于给本机程序一个说话入口。',
    fields: [
      { path: 'backup.enabled', label: '自动备份', type: 'toggle' },
      { path: 'backup.everyDays', label: '每几天备份一次', type: 'number', min: 1, max: 30, unit: '天' },
      { path: 'backup.keep', label: '留几份', type: 'number', min: 1, max: 60, unit: '份' },
      { path: 'backup.coreOnly', label: '只备份核心数据', type: 'toggle' },
      { path: 'backup.skipAttachments', label: '备份不带附件与媒体', type: 'toggle' },
      { path: 'backup.withSecrets', label: '备份带上凭据', type: 'toggle', confirm: true, hint: '无人值守、还会被网盘同步走；默认不带。' },
      { path: 'bridge.port', label: '桥接投递口端口', type: 'number', min: 0, max: 65535, hint: '0 = 不开；开了就绑 127.0.0.1。' },
      { path: 'bridge.claim', label: '允许桥认领会话', type: 'toggle' },
      { path: 'bridge.dirs', label: '桥建会话的目录', type: 'list', wide: true, placeholder: '完整路径，逗号分隔' },
      { path: 'cloud.enabled', label: '云端备份', type: 'toggle', hint: '目标在 DSH 侧栏的「大肥鱼」里配。' },
      { path: 'cloud.everyDays', label: '每几天推一次', type: 'number', min: 1, max: 30, unit: '天' },
      { path: 'cloud.keep', label: '云端留几份', type: 'number', min: 1, max: 60, unit: '份' },
      { path: 'cloud.encrypt', label: '加密后再上传', type: 'toggle' },
    ],
  },
]

/** 点路径读值。 */
export function readPath(obj, dotted) {
  return String(dotted).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj)
}

/** 点路径写值（会补中间对象）。 */
export function writePath(obj, dotted, value) {
  const parts = String(dotted).split('.')
  const last = parts.pop()
  let cur = obj
  for (const p of parts) {
    if (!cur[p] || typeof cur[p] !== 'object' || Array.isArray(cur[p])) cur[p] = {}
    cur = cur[p]
  }
  if (last) cur[last] = value
  return obj
}

/** 字段路径集合，保存时只认这些。 */
export const FIELD_PATHS = new Set(SETTINGS_GROUPS.flatMap((g) => g.fields.map((f) => f.path)))
