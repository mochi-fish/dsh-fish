/* 观测站单页应用。记录只读；环境配置经同源接口校验与确认后保存。 */
(function () {
  'use strict'

  /* ---------- 环境与地址 ---------- */
  // 独立文件或显式 demo 参数使用示例数据。
  var IS_DEMO = location.protocol === 'file:' ||
    new URLSearchParams(location.search).has('demo') ||
    location.pathname.indexOf('/dsh-fish-webui') < 0

  // 页面可能在 /dsh-fish-webui 或 /dsh-fish-webui/ 下，也可能挂在子路径。
  // 统一从当前地址推目录，避免写死前缀。
  var BASE = (function () {
    var p = location.pathname || '/'
    var m = p.match(/\/([^/]*)$/)
    var last = m ? m[1] : ''
    if (last.indexOf('.') >= 0) return p.slice(0, p.length - last.length)
    return p.charAt(p.length - 1) === '/' ? p : p + '/'
  })()

  var DEMO = window.DEMO_DATA || null
  var API_LABEL = IS_DEMO ? '演示数据（demo-data.js）' : BASE + 'api/…'

  /* ---------- 文案表 ---------- */
  var ROUTES = {
    overview: { kicker: '观测站 · 总览', title: '此刻', load: loadOverview },
    map: { kicker: '观测站 · 记忆星图', title: '记忆星图', load: loadMap },
    diary: { kicker: '观测站 · 日记', title: '日记', load: loadDiary },
    events: { kicker: '观测站 · 事件流', title: '事件流', load: loadEvents },
    data: { kicker: '观测站 · 数据', title: '关于这份记忆的账', load: loadData },
    settings: { kicker: '观测站 · 设置', title: '设置', load: loadSettings }
  }
  var STAGES = ['信任', '自主', '主动', '整合']
  var STAGE_KEYS = { trust: 0, autonomy: 1, proactive: 2, integration: 3, int: 3 }

  var TYPE_LABEL = {
    utterance: '判断', narration: '自述', diary: '日记', heard: '听见', voice: '旁听',
    revise: '改口', refusal: '拒绝', reunion: '重聚', comment: '评论', meta: '系统',
    dream: '梦', ask: '提问', answer: '你答', seed: '起点', absence: '空白',
  scene: '画面', mood: '心情',
    grant: '规矩', grant_offer: '规矩', test: '测试',
    person_add: '人物', person_alias: '人物', person_merge: '人物', person_drop: '人物'
  }

  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

  // 没有 hash 时落在哪一页；改这一处就能换默认页。
  var START_ROUTE = '#/overview'

  /* ---------- 状态 ---------- */
  var state = {
    route: 'overview',
    eventType: 'all',
    eventQuery: '',
    eventsRows: [],
    diaryData: null,
    diaryDay: null,
    mapTheme: 'night'
  }
  var cache = {}
  var renderSeq = 0
  state.settings = { schema: null, values: null, original: null, errors: {}, saving: false, modal: null, meta: {} }
  state.archiveImport = { candidates: null, busy: false, job: null, result: '', error: '' }
  state.archiveUsage = null
  state.archiveUsageError = ''
  state.memoryProvider = null
  state.memoryProviderLoading = false
  state.memoryProviderError = ''
  var archiveUsageLoading = false
  var archivePollTimer = null
  var toastTimer = null
  var selfPronoun = '她'
  var modalFocus = null
  function uiText(text) { return String(text || '').split('她').join(selfPronoun) }

  /* ---------- 小工具 ---------- */
  function $(sel, root) { return (root || document).querySelector(sel) }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)) }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'
    })
  }
  function icon(name, cls) {
    return '<svg class="icon ' + (cls || '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>'
  }
  function num(v) {
    var n = Number(v)
    if (!isFinite(n)) return '—'
    return n.toLocaleString('zh-CN')
  }
  function pct(ratio) {
    var n = Number(ratio)
    if (!isFinite(n)) return '—'
    return Math.round(Math.max(0, Math.min(1, n)) * 100) + '%'
  }
  function pad2(n) { return n < 10 ? '0' + n : String(n) }
  function parseTs(ts) { var t = typeof ts === 'number' ? ts : Date.parse(ts); return isFinite(t) ? new Date(t) : null }
  function fmtFull(ts) {
    var d = parseTs(ts)
    if (!d) return '时间未知'
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + WEEK[d.getDay()] + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  }
  function fmtShort(ts) {
    var d = parseTs(ts)
    if (!d) return '—'
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  }
  function fmtDayKey(key) {
    var d = Date.parse(key + 'T12:00:00')
    if (!isFinite(d)) return String(key || '')
    var x = new Date(d)
    return x.getFullYear() + '-' + pad2(x.getMonth() + 1) + '-' + pad2(x.getDate())
  }
  function weekdayOf(key) {
    var d = Date.parse(key + 'T12:00:00')
    return isFinite(d) ? WEEK[new Date(d).getDay()] : ''
  }

  /* ---------- 数据层 ---------- */
  function apiError(res, body) {
    if (res.status === 401) return '登录已失效，请从当前 DSH 的入口重新打开观测站。'
    if (res.status === 403) return '宿主拒绝了这个来源，请在 App 内打开并检查宿主信任的地址。'
    return String((body && (body.error || body.message)) || ('接口返回 HTTP ' + res.status))
  }

  function postJson(path, body) {
    return fetch(BASE + 'api/' + path, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', 'x-fish-webui': '1' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { return null }).then(function (data) {
        if (!res.ok || !data || data.ok === false) throw new Error(apiError(res, data))
        return data
      })
    })
  }

  function api(path, force) {
    var key = path
    var bucket = cache
    if (!force && cache[key] && Date.now() - cache[key].at < 20000) return Promise.resolve(cache[key].value)
    if (!force && cache[key] && cache[key].promise) return cache[key].promise
    if (IS_DEMO) {
      return demoApi(path).then(function (value) {
        cache[key] = { at: Date.now(), value: value }
        return value
      })
    }
    var url = BASE + 'api/' + path
    var entry = {}
    var pending = fetch(url, {
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store'
    }).then(function (res) {
      return res.json().catch(function () { return null }).then(function (body) {
        if (!res.ok) {
          throw new Error(apiError(res, body))
        }
        if (body && body.ok === false) throw new Error(String(body.error || '接口返回了错误'))
        if (!body) throw new Error('接口没有返回 JSON')
        if (cache === bucket && cache[key] === entry) cache[key] = { at: Date.now(), value: body }
        if (body.meta && body.meta.selfPronoun) selfPronoun = body.meta.selfPronoun
        return body
      })
    }, function (err) {
      var e = new Error('连不上观测站的数据接口（' + (err && err.message ? err.message : '网络错误') + '）')
      e.network = true
      throw e
    })
    entry.promise = pending
    cache[key] = entry
    pending.catch(function () { if (cache === bucket && cache[key] === entry) delete cache[key] })
    return pending
  }

  function demoCopy(v) { return JSON.parse(JSON.stringify(v)) }

  function demoApi(path) {
    var p = String(path).split('?')[0]
    if (!DEMO) return Promise.reject(new Error('演示数据没有加载：demo-data.js 不可用'))
    if (p === 'overview' && DEMO.overview) return Promise.resolve(demoCopy(DEMO.overview))
    if (p === 'events' && DEMO.events) return Promise.resolve(demoCopy(DEMO.events))
    if (p === 'diary') {
      if (!DEMO.diary) return Promise.reject(new Error('演示数据里没有日记'))
      return Promise.resolve(demoCopy(DEMO.diary))
    }
    if (p === 'config' && DEMO.config) return Promise.resolve(demoCopy(DEMO.config))
    if (p === 'health' && DEMO.overview) return Promise.resolve(demoCopy(DEMO.overview.health))
    if (p === 'memory' && DEMO.overview) return Promise.resolve(demoCopy(DEMO.overview.memory))
    return Promise.reject(new Error('演示数据里没有 ' + p))
  }

  function get(path) {
    var parts = path.split('.')
    return function (obj, fallback) {
      var cur = obj
      for (var i = 0; i < parts.length; i++) {
        if (cur == null) return fallback
        cur = cur[parts[i]]
      }
      return cur == null ? fallback : cur
    }
  }

  /* ---------- Markdown（只支持标题 / 段落 / 列表 / 引用 / 粗体 / 行内代码） ---------- */
  function inlineMd(s) {
    return esc(s)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
  }

  function mdToHtml(src) {
    var lines = String(src || '').replace(/\r\n?/g, '\n').split('\n')
    var out = []
    var para = []
    var list = null
    var listType = 'ul'
    var quote = []

    function flushPara() {
      if (!para.length) return
      out.push('<p>' + para.map(inlineMd).join('<br>') + '</p>')
      para = []
    }
    function flushList() {
      if (!list) return
      out.push('<' + listType + '>' + list.map(function (x) { return '<li>' + inlineMd(x) + '</li>' }).join('') + '</' + listType + '>')
      list = null
    }
    function flushQuote() {
      if (!quote.length) return
      out.push('<blockquote>' + quote.map(function (x) { return '<p>' + inlineMd(x) + '</p>' }).join('') + '</blockquote>')
      quote = []
    }
    function flushAll() { flushPara(); flushList(); flushQuote() }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i]
      var trimmed = line.trim()
      if (!trimmed) { flushAll(); continue }
      var h = /^(#{1,3})\s+(.*)$/.exec(trimmed)
      if (h) {
        flushAll()
        var level = h[1].length
        out.push('<h' + level + '>' + inlineMd(h[2]) + '</h' + level + '>')
        continue
      }
      var q = /^>\s?(.*)$/.exec(trimmed)
      if (q) { flushPara(); flushList(); quote.push(q[1]); continue }
      var ul = /^[-*]\s+(.*)$/.exec(trimmed)
      if (ul) {
        flushPara(); flushQuote()
        if (!list || listType !== 'ul') { flushList(); list = []; listType = 'ul' }
        list.push(ul[1]); continue
      }
      var ol = /^\d+[.)]\s+(.*)$/.exec(trimmed)
      if (ol) {
        flushPara(); flushQuote()
        if (!list || listType !== 'ol') { flushList(); list = []; listType = 'ol' }
        list.push(ol[1]); continue
      }
      flushList(); flushQuote()
      para.push(trimmed)
    }
    flushAll()
    return out.join('')
  }

  function excerpt(text, max) {
    var s = String(text || '')
    if (s.length <= max) return s
    return s.slice(0, max).replace(/[\s，。；、,.;:]+$/, '') + '…'
  }

  function mdToText(src) {
    return String(src || '')
      .replace(/^#{1,3}\s+/gm, '')
      .replace(/^>\s?/gm, '')
      .replace(/^[-*]\s+/gm, '')
      .replace(/^\d+[.)]\s+/gm, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
  }

  /* ---------- 视图工具 ---------- */
  function emptyHtml(title, text, iconName) {
    return '<div class="empty">' +
      '<span class="empty-icon">' + icon(iconName || 'info') + '</span>' +
      '<h3>' + esc(title) + '</h3>' +
      '<p>' + text + '</p>' +
      '</div>'
  }

  function errorHtml(err) {
    var msg = err && err.message ? err.message : String(err)
    var hint = err && err.network
      ? '确认插件已经启用、宿主还开着，然后再试一次。' : '接口读到了，但这次没给出可用的内容。'
    return '<section class="error-state" role="alert">' +
      '<span class="error-icon">' + icon('alert') + '</span>' +
      '<h3>这一页没读出来</h3>' +
      '<p>' + esc(hint) + '</p>' +
      '<code>' + esc(msg) + '</code>' +
      '<p class="error-meta">数据来源：' + esc(API_LABEL) + '</p>' +
      '<button class="btn btn-primary" type="button" id="retry">' + icon('refresh') + '重试</button>' +
      '</section>'
  }

  function skeletonHtml() {
    return '<div class="page" aria-busy="true" aria-label="正在读取">' +
      '<div class="skeleton skeleton-hero"></div>' +
      '<div class="skeleton-row">' +
      '<div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div>' +
      '<div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div></div>' +
      '<div class="skeleton skeleton-line"></div>' +
      '<div class="skeleton skeleton-line"></div>' +
      '</div>'
  }

  function toast(msg) {
    var el = $('#toast')
    if (!el) return
    el.textContent = msg
    el.classList.add('is-on')
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(function () { el.classList.remove('is-on') }, 1900)
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text)
    }
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.top = '-1000px'
      document.body.appendChild(ta)
      ta.select()
      var ok = false
      try { ok = document.execCommand('copy') } catch (e) { ok = false }
      document.body.removeChild(ta)
      ok ? resolve() : reject(new Error('浏览器不允许复制'))
    })
  }

  /* ---------- 事件条目 ---------- */
  function typeLabel(t) { return TYPE_LABEL[t] || String(t || '事件') }

  var META_LABELS = [
    ['sched:', '排程'], ['wake:', '醒来'], ['seen:', '你来看过'], ['diary:', '写了日记'],
    ['sleep:', '睡前自省'], ['browse:', '逛了一圈'], ['look:', '看了视频'], ['fired:', '定时触发'],
    ['quiet:', '到点但没事'], ['wakefail:', '没醒过来']
  ]

  function metaParts(text) {
    var raw = String(text == null ? '' : text)
    for (var i = 0; i < META_LABELS.length; i++) {
      var prefix = META_LABELS[i][0]
      if (raw.indexOf(prefix) === 0) {
        return { label: META_LABELS[i][1], detail: metaDetail(prefix, raw.slice(prefix.length).trim()) }
      }
    }
    return { label: '系统记录', detail: raw.length > 80 ? raw.slice(0, 80) + '…' : raw }
  }

  function metaDetail(prefix, rest) {
    rest = rest.replace(/^\d{4}-\d{2}-\d{2}\s*/, '')
    if (prefix === 'sched:') {
      var iso = /\d{4}-\d{2}-\d{2}T[\d:.]+Z/.exec(rest)
      if (iso) return fmtShort(iso[0])
      return rest
    }
    if (prefix === 'browse:' && rest.charAt(0) === '[') {
      try { var arr = JSON.parse(rest); if (Array.isArray(arr)) return '刷了 ' + arr.length + ' 条' } catch (err) { /* 原样退回 */ }
    }
    if (prefix === 'seen:') return rest ? '最近 ' + rest : ''
    return rest
  }

  function eventText(ev) {
    var text = String(ev.text == null ? '' : ev.text)
    return esc(text).replace(/\n/g, '<br>')
  }

  function eventRow(ev, opts) {
    opts = opts || {}
    var isMeta = ev.type === 'meta'
    var meta = isMeta ? metaParts(ev.text) : null
    var rawText = String(ev.text == null ? '' : ev.text)
    var shown = isMeta ? (meta.detail || meta.label) : rawText
    var long = shown.length > 130 || shown.split('\n').length > 2
    var id = 'evt-' + String(ev.id || Math.random()).replace(/[^\w-]/g, '')
    var time = opts.compact ? fmtShort(ev.ts) : fmtFull(ev.ts)
    var scene = !isMeta && ev.scene && ev.scene !== 'desk' ? '<span class="event-scene">' + (ev.scene === 'group' ? '群聊' : '私聊') + '</span>' : ''
    var badgeText = isMeta ? meta.label : typeLabel(ev.type)
    return '<li class="event-row" data-id="' + esc(ev.id) + '">' +
      '<span class="badge" data-type="' + esc(ev.type) + '">' + esc(badgeText) + '</span>' +
      '<div class="event-text' + (long ? ' is-clamped' : '') + '" id="' + id + '">' + (isMeta ? esc(shown) : eventText(ev)) + scene + '</div>' +
      '<div class="event-side">' +
      '<time class="event-time" datetime="' + esc(ev.ts) + '" title="' + esc(fmtFull(ev.ts)) + '">' + esc(time) + '</time>' +
      (long ? '<button class="event-toggle" type="button" data-action="toggle" data-target="' + id + '" aria-expanded="false">展开</button>' : '') +
      '</div></li>'
  }

  /* ---------- 总览 ---------- */
  function loadOverview(force) {
    return api('overview', force).then(function (d) { return overviewHtml(d) })
  }

  function stageIndex(id) {
    if (Number.isInteger(id.stage)) return Math.max(0, Math.min(3, id.stage - 1))
    var name = id.stageName || id.stage || ''
    var i = STAGES.indexOf(name)
    if (i >= 0) return i
    var k = STAGE_KEYS[String(id.stage || '').toLowerCase()]
    return typeof k === 'number' ? k : 0
  }

  function overviewHtml(o) {
    var id = o.identity || {}
    var mem = o.memory || {}
    var counts = id.counts || {}
    var rec = o.recent || {}
    var events = rec.events || []
    var herEvents = events.filter(function (e) { return e.type !== 'meta' })
    var sysCount = events.length - herEvents.length
    var ready = get('meta.dataReady')(o)
    var name = id.name || '还没有名字'
    var idx = stageIndex(id)
    var stageName = id.stageName || STAGES[idx] || '信任'

    var hero = '<section class="card hero">' +
      '<div class="hero-main">' +
      '<p class="eyebrow">此刻</p>' +
      '<div class="hero-name">' + icon('fish', 'hero-mark') + '<span>' + esc(name) + '</span></div>' +
      '<div class="hero-meta">' +
      '<span>' + icon('clock') + (id.day ? '第 <b>' + num(id.day) + '</b> 天' : '还没开始') + '</span>' +
      '<span>成长周期 <b>' + num(id.growthDays) + '</b> 天</span>' +
      (id.absenceDays ? '<span>冷落 <b>' + num(id.absenceDays) + '</b> 天</span>' : '') +
      '<span>阶段 <b>' + esc(stageName) + '</b></span>' +
      '</div>' +
      '<p class="hero-line">' + esc(statusLine(o)) + '</p>' +
      '</div>' +
      stageBlock(id, idx) +
      '</section>'

    var stats = '<section class="stats" aria-label="四个数字">' +
      statCard('chart', '判断', num(id.beliefCount), '其中固化 ' + num(id.solidCount) + ' 条') +
      statCard('check', '立场', num(id.stanceCount), id.stanceCount ? '已经成形的立场' : '四个阶段走完才谈得上立场') +
      statCard('events', '记录', num(counts.total), '全部记录 ' + num(counts.all) + ' 条（含系统 ' + num(counts.meta) + '）') +
      statCard('diary', '日记', num(mem.diariesWritten), '覆盖 ' + num(mem.diaries) + ' 天') +
      '</section>'

    var eventList = herEvents.length
      ? '<ul class="event-list">' + herEvents.slice(0, 8).map(function (ev) { return eventRow(ev, { compact: true }) }).join('') + '</ul>'
      : emptyHtml('暂无事件', '新的记录会显示在这里。', 'events')
    if (sysCount > 0) eventList += '<p class="events-fold">另有 ' + num(sysCount) + ' 条系统记录（排程、醒来、看过）</p>'

    var left = '<section class="card">' +
      '<div class="card-head"><h2 class="card-title">最近事件</h2>' +
      '<span class="card-sub">最新 ' + num(Math.min(herEvents.length, 8)) + ' 条</span>' +
      '<a class="card-link" href="#/events">全部事件 →</a></div>' +
      '<div class="card-body">' + eventList + '</div></section>'

    var digest = rec.diary && rec.diary.text
      ? '<div class="digest-date"><b>' + esc(fmtDayKey(rec.diary.date)) + '</b><span>' + esc(weekdayOf(rec.diary.date)) + '</span></div>' +
        '<p class="digest-text">' + esc(excerpt(mdToText(rec.diary.text), 150)) + '</p>' +
        '<p class="digest-more"><a href="#/diary">读全文 →</a></p>'
      : emptyHtml('暂无可见日记', '尚未写日记，或日记设置为不可见。', 'diary')

    var right = '<section class="card">' +
      '<div class="card-head"><h2 class="card-title">最近一篇日记</h2>' +
      '<a class="card-link" href="#/diary">日记 →</a></div>' +
      '<div class="card-body">' + digest + '</div></section>' +
      healthCard(o.health) +
      '<section class="card"><div class="card-head"><h2 class="card-title">去别处看看</h2></div>' +
      '<div class="card-body"><div class="quick">' +
      '<a href="#/map">' + icon('map') + '<span>记忆星图</span><span class="quick-sub">判断连成的样子</span></a>' +
      '<a href="#/events">' + icon('events') + '<span>事件流</span><span class="quick-sub">按类型翻</span></a>' +
      '<a href="#/data">' + icon('data') + '<span>数据</span><span class="quick-sub">预算与计数</span></a>' +
      '</div></div></section>'

    var banner = ready === false
      ? '<div class="notice">' + icon('alert') +
        '<div><p><strong>数据层还没就绪。</strong>插件在，但只读数据层没加载起来。先看插件日志，再刷新这一页。</p></div></div>'
      : ''

    return banner + hero + stats + '<div class="grid-main"><div class="stack">' + left + '</div><div class="stack">' + right + '</div></div>'
  }

  function statusLine(o) {
    var st = o.status || {}
    if (st.label && st.detail) return st.label + ' · ' + st.detail
    if (st.label) return st.label
    return '等待新的记录。'
  }

  function stageBlock(id, idx) {
    var steps = STAGES.map(function (s, i) {
      var cls = 'stage-step' + (i < idx ? ' is-done' : '') + (i === idx ? ' is-now' : '')
      return '<div class="' + cls + '">' + s + '</div>'
    }).join('')
    var note = '四个阶段走完才会开始有立场。现在走到「' + (STAGES[idx] || '信任') + '」。'
    if (id.stageForced) note += '阶段中包含被迫越过的瓶颈。'
    return '<div class="stage">' +
      '<div class="stage-head"><span class="stage-name">' + esc(id.stageName || STAGES[idx]) + '</span>' +
      '<span class="stage-idx">' + (idx + 1) + ' / 4</span></div>' +
      '<div class="stage-track">' + steps + '</div>' +
      '<p class="stage-note">' + esc(note) + '</p>' +
      '</div>'
  }

  function statCard(iconName, label, value, note) {
    return '<article class="card stat">' +
      '<div class="stat-top">' + icon(iconName) + '<span>' + esc(label) + '</span></div>' +
      '<p class="stat-value">' + esc(value) + '</p>' +
      '<p class="stat-note">' + esc(note) + '</p>' +
      '</article>'
  }

  function healthCard(h) {
    var tip = healthTip(h)
    return '<section class="card"><div class="card-head"><h2 class="card-title">健康</h2>' +
      '<a class="card-link" href="#/data">分项 →</a></div>' +
      '<div class="card-body">' +
      '<div class="health-tone" data-tone="' + tip.tone + '">' + icon(tip.icon) + '<b>' + esc(tip.title) + '</b></div>' +
      '<ul class="health-list">' + tip.items.map(function (t) { return '<li>' + t + '</li>' }).join('') + '</ul>' +
      '</div></section>'
  }

  function healthTip(h) {
    if (!h || h.empty) {
      return {
        tone: 'quiet', icon: 'info', title: '还太早',
        items: ['尚无判断记录。']
      }
    }
    var items = []
    var tone = 'ok'
    if (Number(h.tensionsTotal) > 0) {
      tone = 'warn'
      var pair = (h.tensions && h.tensions[0]) || {}
      // 2026-12-07（审查报告 P2-4）：`get(path)` 回的是一个 (obj, fallback) 函数，
      // 原来把 fallback 写在了 path 的位置上，等于每次都没有兜底。
      var a = get('a.text')(pair, '')
      var b = get('b.text')(pair, '')
      items.push('有 <b>' + num(h.tensionsTotal) + '</b> 处两句话对不上' +
        (a && b ? '：' + esc(a) + ' ↔ ' + esc(b) : ''))
    }
    if (Number(h.flips) > 0) {
      tone = 'warn'
      items.push('本周有 <b>' + num(h.flips) + '</b> 次一天之内翻面')
    }
    var guards = Number(get('guards.rewrite')(h, 0)) + Number(get('guards.secret')(h, 0))
    if (guards > 0) {
      tone = 'warn'
      items.push('本周拦下 <b>' + num(guards) + '</b> 次想改写自己、或把秘密发出去的话')
    }
    var stale = Array.isArray(h.stale) ? h.stale : []
    if (stale.length) {
      var maxDays = 0
      stale.forEach(function (s) { maxDays = Math.max(maxDays, Number(s.days) || 0) })
      items.push('<b>' + num(stale.length) + '</b> 条判断快被忘掉（最久 ' + num(maxDays) + ' 天没被提起）')
    }
    var near = Array.isArray(h.nearSolid) ? h.nearSolid : []
    if (near.length) items.push('<b>' + num(near.length) + '</b> 条判断再被提起一次就固化')
    if (!items.length) items.push('没有矛盾、没有冷掉的判断，这一周很安静。')
    items = items.slice(0, 3)
    return { tone: tone, icon: tone === 'warn' ? 'alert' : 'check', title: tone === 'warn' ? '有几点值得看一眼' : '记忆体检正常', items: items }
  }

  /* ---------- 记忆星图 ---------- */
  function loadMap() {
    return Promise.resolve(mapHtml())
  }

  function mapSrc() {
    return BASE + 'map?embed=1&theme=' + encodeURIComponent(state.mapTheme)
  }

  function mapHtml() {
    if (IS_DEMO) return mapDemoHtml()
    var bar = '<div class="map-bar">' +
      '<div class="seg" role="group" aria-label="星图配色">' +
      '<button type="button" data-action="map-theme" data-theme="night" class="' + (state.mapTheme === 'night' ? 'is-active' : '') + '" aria-pressed="' + (state.mapTheme === 'night') + '">' + icon('moon') + '深空</button>' +
      '<button type="button" data-action="map-theme" data-theme="day" class="' + (state.mapTheme === 'day' ? 'is-active' : '') + '" aria-pressed="' + (state.mapTheme === 'day') + '">' + icon('sun') + '日间</button>' +
      '</div>' +
      '<span class="map-hint"></span>' +
      '<span class="spacer"></span>' +
      '<a class="btn" href="' + esc(BASE + 'map') + '" target="_blank" rel="noopener">' + icon('external') + '新窗口打开</a>' +
      '</div>'
    return '<section class="card map-card">' + bar +
      '<div class="map-body"><iframe class="map-frame" title="记忆星图" src="' + esc(mapSrc()) + '"></iframe></div>' +
      '</section>'
  }

  function mapDemoHtml() {
    var nodes = [
      [118, 96], [196, 62], [268, 108], [332, 74], [402, 112], [470, 78], [548, 104],
      [206, 152], [312, 166], [430, 156], [520, 172], [160, 40], [380, 40], [600, 60]
    ]
    var links = [
      [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [0, 7], [7, 8], [8, 9], [9, 10],
      [7, 2], [8, 4], [11, 1], [12, 3], [13, 5], [10, 6]
    ]
    var lines = links.map(function (p) {
      var a = nodes[p[0]], b = nodes[p[1]]
      return '<line x1="' + a[0] + '" y1="' + a[1] + '" x2="' + b[0] + '" y2="' + b[1] + '" stroke="rgba(120,160,255,.22)" stroke-width="1"/>'
    }).join('')
    var dots = nodes.map(function (p, i) {
      var r = i % 4 === 0 ? 4.2 : 3
      var fill = i % 5 === 0 ? '#2F63FF' : i % 7 === 0 ? '#2BB3AE' : 'rgba(190,210,255,.75)'
      return '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="' + r + '" fill="' + fill + '"/>'
    }).join('')
    var rings = '<circle cx="360" cy="108" r="46" fill="none" stroke="rgba(120,160,255,.14)"/>' +
      '<circle cx="360" cy="108" r="92" fill="none" stroke="rgba(120,160,255,.1)"/>' +
      '<circle cx="360" cy="108" r="140" fill="none" stroke="rgba(120,160,255,.07)"/>'
    var stage = '<div class="map-stage" role="img" aria-label="记忆星图示意：一圈一圈的判断连在一起">' +
      '<svg viewBox="0 0 720 216" preserveAspectRatio="xMidYMid slice">' + rings + lines + dots + '</svg></div>'

    var body = '<div class="map-fallback"><div class="map-fallback-inner">' + stage +
      '<div class="map-caption"><p><strong>记忆星图在正式环境里整幅嵌入这里。</strong>' +
      '它由独立页面 /map 提供：每一条判断是一个点，改口和矛盾会把点连起来；深空底色只属于星图。</p>' +
      '<a class="btn" href="../../memorymap-page.html" target="_blank" rel="noopener">' + icon('external') + '打开星图页面</a></div>' +
      '<div class="map-legend"><span><i></i>判断</span><span><i data-k="stance"></i>立场</span><span><i data-k="scar"></i>疤</span></div>' +
      '<p class="map-hint">现在看到的是演示数据；真实星图需要插件在宿主里跑起来。</p>' +
      '</div></div>'

    var bar = '<div class="map-bar">' +
      '<span class="badge" data-type="diary">演示</span>' +
      '<span class="map-hint">演示模式不请求网络，也不嵌 iframe。</span>' +
      '</div>'
    return '<section class="card map-card">' + bar + body + '</section>'
  }

  /* ---------- 日记 ---------- */
  function loadDiary(force) {
    var token = renderSeq
    return api('diary', force).then(function (d) {
      if (token !== renderSeq) return ''
      state.diaryData = d
      var dates = Array.isArray(d.dates) ? d.dates : []
      if (!state.diaryDay || dates.indexOf(state.diaryDay) < 0) state.diaryDay = dates[0] || null
      return diaryHtml(d)
    })
  }

  function diaryText(date) {
    var d = state.diaryData || {}
    var items = Array.isArray(d.items) ? d.items : []
    for (var i = 0; i < items.length; i++) if (items[i].date === date) return items[i].text || ''
    return ''
  }

  function diaryHtml(d) {
    if (!d.enabled) {
      return '<section class="card"><div class="card-body">' +
        emptyHtml('日记已关闭', '可在设置中启用日记。', 'diary') +
        '</div></section>'
    }
    var dates = Array.isArray(d.dates) ? d.dates : []
    var note = d.visible === false
      ? '<div class="notice">' + icon('lock') + '<div><p>日记当前设为不可见。</p></div></div>'
      : ''
    if (!dates.length) {
      return note + '<section class="card"><div class="card-body">' +
        emptyHtml('还没有日记', '写下第一篇日记后显示。', 'diary') + '</div></section>'
    }
    var idxHtml = '<div class="card diary-index">' +
      '<div class="diary-index-head">共 ' + num(dates.length) + ' 篇</div>' +
      '<ul>' + dates.map(function (key) {
        var active = key === state.diaryDay
        return '<li><button type="button" class="diary-date' + (active ? ' is-active' : '') + '" data-action="day" data-day="' + esc(key) + '" aria-pressed="' + active + '">' +
          '<span class="d-main">' + esc(String(key).slice(5)) + '</span>' +
          '<span class="d-week">' + esc(weekdayOf(key)) + '</span>' +
          '</button></li>'
      }).join('') + '</ul></div>'
    var paper = '<section class="card diary-paper" id="diary-paper">' + diaryPaperHtml() + '</section>'
    return note + '<div class="diary-layout">' + idxHtml + paper + '</div>'
  }

  function diaryPaperHtml() {
    var day = state.diaryDay
    if (!day) return emptyHtml('选择日期', '暂无选中的日记。', 'diary')
    var text = diaryText(day)
    var chars = mdToText(text).length
    return '<div class="diary-paper-head"><h2>' + esc(fmtDayKey(day)) + '</h2>' +
      '<span class="card-sub">' + esc(weekdayOf(day)) + ' · ' + num(chars) + ' 字</span></div>' +
      (text ? '<article class="md">' + mdToHtml(text) + '</article>'
        : emptyHtml('这一天没有正文', '日期在，但内容没读出来。', 'info'))
  }

  /* ---------- 事件流 ---------- */
  // 2026-12-18（审计 3F G22-05）：打字时由服务端按 q 搜全集，再在前端按类型筛；
  // 只按当前已取回的 300 条过滤会把更早的事件误报成「没有匹配」。
  var eventsFilterTimer = null
  var eventsFilterSeq = 0
  function eventsQueryPath() {
    var q = state.eventQuery.trim()
    if (q) return 'events?limit=300&q=' + encodeURIComponent(q)
    return 'events?days=90&limit=300'
  }
  function loadEvents(force) {
    return api(eventsQueryPath(), force).then(function (d) {
      var rows = Array.isArray(d.rows) ? d.rows.slice() : []
      rows.sort(function (a, b) { return Number(parseTs(b.ts)) - Number(parseTs(a.ts)) })
      state.eventsRows = rows
      state.eventsTotal = Number(d.total) || 0
      if (state.eventType !== 'all' && !rows.some(function (r) { return r.type === state.eventType })) state.eventType = 'all'
      return eventsHtml(d)
    })
  }

  function refreshEventsForQuery() {
    var seq = ++eventsFilterSeq
    loadEvents(true).then(function (html) {
      if (seq !== eventsFilterSeq || state.route !== 'events') return
      var card = $('#events-card')
      if (card) card.outerHTML = html
      var input = $('#event-q')
      if (input) {
        input.focus()
        var len = input.value.length
        try { input.setSelectionRange(len, len) } catch (err) { /* 非输入框或类型不支持时忽略 */ }
      }
    }).catch(function (err) {
      if (seq === eventsFilterSeq) toast(err.message || '事件读取失败')
    })
  }

  function typeCounts(rows) {
    var map = {}
    rows.forEach(function (r) { map[r.type] = (map[r.type] || 0) + 1 })
    return Object.keys(map).sort(function (a, b) { return map[b] - map[a] }).map(function (k) {
      return { type: k, count: map[k] }
    })
  }

  function eventsHtml(d) {
    var rows = state.eventsRows
    var counts = typeCounts(rows)
    var total = Number(d && d.total) || 0
    var searching = Boolean(state.eventQuery.trim())
    var truncated = total > rows.length
    var chips = '<button type="button" class="chip' + (state.eventType === 'all' ? ' is-active' : '') + '" data-action="type" data-type="all" aria-pressed="' + (state.eventType === 'all') + '">全部 <span class="chip-count">' + num(rows.length) + '</span></button>' +
      counts.slice(0, 9).map(function (c) {
        return '<button type="button" class="chip' + (state.eventType === c.type ? ' is-active' : '') + '" data-action="type" data-type="' + esc(c.type) + '" aria-pressed="' + (state.eventType === c.type) + '">' +
          esc(typeLabel(c.type)) + ' <span class="chip-count">' + num(c.count) + '</span></button>'
      }).join('')

    return '<section class="card" id="events-card">' +
      '<div class="card-head"><h2 class="card-title">事件流</h2>' +
      '<span class="card-sub">' + (searching ? '全部时间 · 搜索' : '近 90 天 · 只读') + '</span>' +
      '<span class="card-link events-count" id="events-count">' + num(rows.length) + ' 条</span></div>' +
      '<div class="card-body events-toolbar">' +
      '<div class="events-filters">' +
      '<div class="chips" id="type-chips">' + chips + '</div>' +
      '<label class="field" for="event-q">' + icon('search') +
      '<input id="event-q" type="search" placeholder="搜事件文本…" autocomplete="off" value="' + esc(state.eventQuery) + '" aria-label="搜索事件文本"></label>' +
      '</div></div>' +
      '<ul class="event-list events-list" id="events-list">' + filteredRowsHtml() + '</ul>' +
      '<p class="events-foot">按时间倒序。' +
      '本页 ' + num(rows.length) + ' 条' +
      (total ? '，全部共 ' + num(total) + ' 条' : '') +
      (rows.filter(function (r) { return r.type === 'meta' }).length
        ? '，其中系统记录 ' + num(rows.filter(function (r) { return r.type === 'meta' }).length) + ' 条'
        : '') + '。' +
      (truncated
        ? '这里只列出' + (searching ? '前 300 条匹配结果' : '最近 90 天的前 300 条') + '，更早或更多内容请换搜索词，或到「数据」页用全局搜索。'
        : '') + '</p>' +
      '</section>'
  }

  function filterRows() {
    var q = state.eventQuery.trim().toLowerCase()
    return state.eventsRows.filter(function (r) {
      if (state.eventType !== 'all' && r.type !== state.eventType) return false
      if (!q) return true
      return String(r.text || '').toLowerCase().indexOf(q) >= 0
    })
  }

  function filteredRowsHtml() {
    var rows = filterRows()
    if (!rows.length) {
      return '<li>' + emptyHtml('没有匹配的事件', '换个类型，或者把搜索词写短一点。', 'search') + '</li>'
    }
    return rows.map(function (ev) { return eventRow(ev) }).join('')
  }

  function applyEventFilter() {
    var list = $('#events-list')
    if (!list) return
    list.innerHTML = filteredRowsHtml()
    var count = $('#events-count')
    if (count) count.textContent = num(filterRows().length) + ' 条'
    $$('#type-chips .chip').forEach(function (c) {
      var on = c.getAttribute('data-type') === state.eventType
      c.classList.toggle('is-active', on)
      c.setAttribute('aria-pressed', String(on))
    })
  }

  /* ---------- 数据 ---------- */
  function loadData(force) {
    return api('overview', force).then(function (d) { return dataHtml(d) })
  }

  function dataHtml(o) {
    var m = o.memory || {}
    var sec = m.sections || {}
    var id = o.identity || {}
    var h = o.health || {}
    var p = o.paths || {}
    var doc = m.selfDoc || {}
    var chars = Number(doc.chars || 0)
    var budget = Number(doc.budget || 0)
    var ratio = typeof doc.usedRatio === 'number' ? doc.usedRatio : (budget ? chars / budget : 0)
    var tone = ratio >= 0.92 ? 'danger' : ratio >= 0.75 ? 'warn' : 'ok'
    var dropped = Array.isArray(doc.dropped) ? doc.dropped : []

    var budgetCard = '<section class="card"><div class="card-head"><h2 class="card-title">身份文档预算</h2>' +
      '<span class="card-sub">每轮读取的自我说明</span></div>' +
      '<div class="card-body">' +
      '<div class="budget-top"><p class="budget-value">' + num(chars) + '<small> / ' + num(budget) + ' 字</small></p>' +
      '<span class="badge" data-type="diary">' + pct(ratio) + ' 已用</span></div>' +
      '<div class="meter budget-meter"><div class="meter-fill" data-tone="' + tone + '" style="width:' + pct(ratio) + '"></div></div>' +
      '<div class="budget-foot">' +
      '<span>判断摆出 <b>' + num(sec.beliefsShown) + '</b> 条</span>' +
      '<span>折叠 <b>' + num(sec.beliefsFolded) + '</b> 条</span>' +
      '<span>丢掉 <b>' + num(dropped.length) + '</b> 条</span>' +
      '<span>字节 <b>' + num(doc.bytes) + '</b></span>' +
      '</div></div></section>'

    var countsCard = '<section class="card"><div class="card-head"><h2 class="card-title">计数</h2>' +
      '<span class="card-sub">事件统计</span></div>' +
      '<div class="card-body"><dl class="kv">' +
      kvRow('判断', '活跃 <b>' + num(id.beliefCount) + '</b> · 固化 <b>' + num(id.solidCount) + '</b> · 疤 <b>' + num(id.scarCount) + '</b>') +
      kvRow('立场', '<b>' + num(id.stanceCount) + '</b> 条') +
      kvRow('旁听的原话', '<b>' + num(sec.voices) + '</b> 条') +
      kvRow('事件', '记录 <b>' + num(m.events) + '</b> · 全部 <b>' + num(m.eventsAll) + '</b> · 系统 <b>' + num(get('identity.counts.meta')(o, 0)) + '</b>') +
      kvRow('日记', '<b>' + num(m.diariesWritten) + '</b> 篇 · 覆盖 ' + num(m.diaries) + ' 天') +
      kvRow('会话', '已聊 <b>' + num(get('session.turns')(m, 0)) + '</b> / ' + num(get('session.rotateAfter')(m, 0)) + ' 轮') +
      kvRow('睡眠', '每 ' + num(get('sleep.everyDays')(m, 0)) + ' 天一次 · 上次 ' + esc(get('sleep.last')(m, '—'))) +
      '</dl></div></section>'

    var healthMetrics = '<section class="card"><div class="card-head"><h2 class="card-title">健康分项</h2>' +
      '<span class="card-sub">只算数，不打分</span></div><div class="card-body">' +
      '<dl class="metrics">' +
      metric('判断总数', num(h.beliefs), '') +
      metric('固化', num(h.solid), '') +
      metric('矛盾', num(h.tensionsTotal), '') +
      metric('冷掉', num((h.stale || []).length), '快被忘掉') +
      metric('本周改口', num(get('revises.week')(h, 0)), '') +
      metric('本周拦截', num(Number(get('guards.rewrite')(h, 0)) + Number(get('guards.secret')(h, 0))), '') +
      metric('八股比例', stockPct(h), '短句里的固定措辞') +
      metric('引到具体东西', anchored(h), '带书名 / 原话') +
      metric('被折叠', num(h.faded), '') +
      '</dl>' +
      '</div></section>'

    var paths = [
      ['数据根目录', p.root],
      ['事件流', p.events],
      ['日记目录', p.diary],
      ['会话目录', p.home],
      ['运行日志', p.log]
    ]
    var pathCard = '<section class="card"><div class="card-head"><h2 class="card-title">数据路径</h2>' +
      '<span class="card-sub">只读；复制到资源管理器里看</span></div><div class="card-body"><div class="path-list">' +
      paths.filter(function (r) { return r[1] }).map(function (r) {
        return '<div class="path-row"><span class="path-name">' + esc(r[0]) + '</span>' +
          '<code class="path-value">' + esc(r[1]) + '</code>' +
          '<button class="copy-btn" type="button" data-action="copy" data-copy="' + esc(r[1]) + '" title="复制路径">' + icon('copy') + '复制</button></div>'
      }).join('') +
      '</div></div></section>'

    var readonly = '<div class="notice">' + icon('lock') +
      '<div><p><strong>全部只读。</strong>这一页不会写 events.jsonl、不会重建 state、不会触发唤醒，也不发任何网络请求。</p></div></div>'

    return readonly + '<div class="data-top">' + budgetCard + countsCard + '</div>' + healthMetrics + pathCard
  }

  function kvRow(k, v) {
    return '<div class="kv-row"><dt>' + esc(k) + '</dt><dd>' + v + '</dd></div>'
  }

  function metric(k, v, hint) {
    return '<div class="metric"><dt>' + esc(k) + '</dt><dd>' + esc(v) +
      (hint ? '<span class="metric-hint">' + esc(hint) + '</span>' : '') + '</dd></div>'
  }

  function stockPct(h) {
    var s = get('stock.chat')(h, null)
    if (!s || !s.total) return '—'
    return Math.round((s.hit / s.total) * 100) + '%'
  }

  function anchored(h) {
    var s = h.speech
    if (!s || !s.total) return '—'
    return s.anchored + ' / ' + s.total
  }

  /* ---------- 设置 ---------- */
  function loadSettings(force) {
    var token = renderSeq
    if (state.settings.schema && state.settings.values && (state.settings.saving || (!force && changedFields().length))) {
      return Promise.resolve(settingsFormHtml())
    }
    return loadSettingsSchema().then(function (schema) {
      var got
      if (IS_DEMO) {
        got = Promise.resolve({
          values: demoCopy(get('settings.values')(DEMO, {})),
          meta: demoCopy(get('settings.meta')(DEMO, {}))
        })
      } else {
        got = api('settings', force).then(function (d) {
          return { values: d.values || {}, meta: d.meta || {} }
        })
      }
      return got.then(function (data) {
        if (token !== renderSeq) return ''
        state.settings.schema = schema
        state.settings.values = clone(data.values)
        state.settings.original = clone(data.values)
        state.settings.errors = {}
        state.settings.meta = data.meta || {}
        state.settings.saving = false
        state.settings.modal = null
        state.settings.dropped = []
        loadArchiveUsage()
        loadMemoryProvider()
        return settingsFormHtml()
      }, function (err) { return settingsUnavailable(err) })
    }, function (err) { return settingsUnavailable(err) })
  }

  function settingsUnavailable(err) {
    var msg = err && err.message ? err.message : String(err)
    var hint = location.protocol === 'file:'
      ? '本地文件模式不允许浏览器加载设置模板（settings-schema.js）。用插件地址打开（http）就能编辑；下面是只读环境摘要。'
      : '设置接口这次没读到。下面先给只读环境摘要；修好后点上面的重试。'
    return '<div class="notice">' + icon('alert') + '<div><p><strong>设置表单没加载起来。</strong></p>' +
      '<p>' + esc(hint) + '</p><p class="error-meta">' + esc(msg) + '</p></div></div>' +
      '<div id="settings-fallback"></div>'
  }

  function windowText(cfg) {
    if (!cfg) return ''
    var w = cfg.window
    if (Array.isArray(w) && w.length === 2 && typeof w[0] === 'string') return w[0] + ' – ' + w[1]
    var ws = cfg.windows
    if (Array.isArray(ws) && ws.length) {
      return ws.map(function (x) { return Array.isArray(x) ? x[0] + ' – ' + x[1] : '' }).filter(Boolean).join('、')
    }
    return ''
  }

  function envRows(o, cfgWrap) {
    var meta = o.meta || {}
    var cfg = cfgWrap && !cfgWrap.__error ? (cfgWrap.config || {}) : null
    var rows = []
    rows.push(['运行环境', '大肥鱼插件'])
    rows.push(['插件版本', meta.version ? 'v' + meta.version : ''])
    rows.push(['醒着的时间段', cfg ? windowText(cfg) : ''])
    rows.push(['每天醒来', cfg && cfg.wakesPerDay != null ? cfg.wakesPerDay + ' 次' : ''])
    rows.push(['每天事件上限', cfg && cfg.daily && cfg.daily.events != null ? cfg.daily.events + ' 条' : ''])
    rows.push(['日记', cfg ? (cfg.diary && cfg.diary.enabled ? '开着' : '关着') +
      (cfg.diary && cfg.diary.visible === false ? ' · 不可见' : ' · 可见') : ''])
    rows.push(['多久不来算冷落', cfg && cfg.absenceAfterDays != null ? cfg.absenceAfterDays + ' 天' : ''])
    rows.push(['上网', cfg && cfg.browse ? (cfg.browse.enabled ? '开着' : '关着') : ''])
    rows.push(['数据目录', meta.root || get('paths.root')(o, '')])
    rows.push(['数据层', meta.dataReady === false ? '没就绪' : meta.dataReady ? '已就绪' : ''])
    rows.push(['配置', cfgWrap && (cfgWrap.__error || cfgWrap.broken) ? '无法读取' : cfgWrap && cfgWrap.fresh ? '默认值' : cfgWrap ? '已加载' : ''])
    rows.push(['这一页生成于', meta.generatedAt ? fmtFull(meta.generatedAt) : ''])
    return rows
  }

  function settingsReadonlyHtml(o, cfgWrap) {
    var cfgFailed = !!(cfgWrap && cfgWrap.__error)
    var rows = envRows(o, cfgWrap)
    var banner = '<div class="notice settings-note">' + icon('lock') +
      '<div><p><strong>环境摘要</strong></p><p>设置表单暂不可用，请刷新重试。</p></div></div>'

    var envCard = '<section class="card"><div class="card-head"><h2 class="card-title">运行环境</h2>' +
      '<span class="card-sub">只读</span></div><div class="card-body">' +
      rows.map(function (r) {
        var val = r[1]
        var empty = val === '' || val == null
        return '<div class="setting-row"><span class="setting-key">' + esc(r[0]) + '</span>' +
          '<span class="setting-val"' + (empty ? ' data-empty="1"' : '') + '>' + (empty ? '—' : esc(val)) + '</span></div>'
      }).join('') +
      (cfgFailed ? '<p class="events-foot" style="padding-top:12px">环境参数这次没读到：' +
        esc(cfgWrap.__error.message || '接口不可用') + '。上面的版本、目录这些仍然可用。</p>' : '') +
      '</div></section>'

    return banner + envCard
  }


  /* ---------- 设置：可编辑表单 ---------- */
  var settingsSchemaPromise = null

  function loadSettingsSchema() {
    if (settingsSchemaPromise) return settingsSchemaPromise
    settingsSchemaPromise = import('./settings-schema.js').then(function (mod) {
      var groups = mod.SETTINGS_GROUPS || (mod.default && mod.default.SETTINGS_GROUPS) || null
      if (!Array.isArray(groups) || !groups.length) throw new Error('settings-schema.js 里没有 SETTINGS_GROUPS')
      return groups
    }, function (err) {
      settingsSchemaPromise = null
      throw err
    })
    return settingsSchemaPromise
  }

  function getPath(obj, path) {
    return String(path).split('.').reduce(function (o, k) { return o == null ? undefined : o[k] }, obj)
  }

  function setPath(obj, path, value) {
    var parts = String(path).split('.')
    var last = parts.pop()
    var cur = obj
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i]
      if (!cur[p] || typeof cur[p] !== 'object' || Array.isArray(cur[p])) cur[p] = {}
      cur = cur[p]
    }
    cur[last] = value
    return obj
  }

  function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)) }

  function mergeDeep(base, extra) {
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return extra
    var out = base && typeof base === 'object' && !Array.isArray(base) ? base : {}
    Object.keys(extra).forEach(function (k) {
      var v = extra[k]
      if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = mergeDeep(out[k], v)
      else out[k] = v
    })
    return out
  }

  function slugPath(path) { return String(path).replace(/[^a-zA-Z0-9_-]/g, '-') }

  function allFields() {
    var groups = state.settings.schema || []
    var out = []
    groups.forEach(function (g) { out = out.concat(g.fields || []) })
    return out
  }

  function fieldByPath(path) {
    var fields = allFields()
    for (var i = 0; i < fields.length; i++) if (fields[i].path === path) return fields[i]
    return null
  }

  function normValue(f, v) {
    if (!f) return v
    if (f.type === 'number') { var n = Number(v); return isFinite(n) ? n : null }
    if (f.type === 'toggle') return Boolean(v)
    if (f.type === 'select') return String(v == null ? '' : v)
    if (f.type === 'list') return (Array.isArray(v) ? v : []).map(String).filter(Boolean)
    if (f.type === 'windows') {
      return (Array.isArray(v) ? v : []).map(function (x) { return [String(x && x[0] || ''), String(x && x[1] || '')] })
    }
    return v == null ? '' : v
  }

  function changedFields() {
    if (!state.settings.values || !state.settings.original) return []
    return allFields().filter(function (f) {
      var a = normValue(f, getPath(state.settings.values, f.path))
      var b = normValue(f, getPath(state.settings.original, f.path))
      return JSON.stringify(a) !== JSON.stringify(b)
    })
  }

  function fieldError(f, v) {
    if (f.type === 'number') {
      if (v === '' || v == null || !isFinite(Number(v))) return '要填一个数字'
      var n = Number(v)
      if (f.min != null && n < f.min) return '不能小于 ' + f.min + (f.unit || '')
      if (f.max != null && n > f.max) return '不能大于 ' + f.max + (f.unit || '')
    }
    if (f.type === 'windows') {
      var rows = Array.isArray(v) ? v : []
      if (!rows.length) return '至少留一段'
      for (var i = 0; i < rows.length; i++) {
        if (!/^\d{2}:\d{2}$/.test(String(rows[i][0] || '')) || !/^\d{2}:\d{2}$/.test(String(rows[i][1] || ''))) {
          return '第 ' + (i + 1) + ' 段的开始或结束没填完整'
        }
      }
    }
    return ''
  }

  function validateSettings() {
    var errors = {}
    changedFields().forEach(function (f) {
      var msg = fieldError(f, getPath(state.settings.values, f.path))
      if (msg) errors[f.path] = msg
    })
    state.settings.errors = errors
    return errors
  }

  function controlHtml(f, v) {
    var id = 'fld-' + slugPath(f.path)
    var labelledby = 'lbl-' + slugPath(f.path)
    if (f.type === 'number') {
      var step = f.step != null ? f.step : 1
      return '<div class="stepper">' +
        '<button type="button" class="step-btn" data-action="step" data-path="' + esc(f.path) + '" data-delta="-' + step + '" aria-label="减少">−</button>' +
        '<input id="' + id + '" class="step-input" type="number" inputmode="numeric" data-field="' + esc(f.path) + '" data-kind="number" aria-labelledby="' + labelledby + '"' +
        ' value="' + esc(v == null ? '' : v) + '"' +
        (f.min != null ? ' min="' + f.min + '"' : '') + (f.max != null ? ' max="' + f.max + '"' : '') + ' step="' + step + '">' +
        '<button type="button" class="step-btn" data-action="step" data-path="' + esc(f.path) + '" data-delta="' + step + '" aria-label="增加">+</button>' +
        (f.unit ? '<span class="unit">' + esc(f.unit) + '</span>' : '') +
        '</div>'
    }
    if (f.type === 'toggle') {
      return '<button id="' + id + '" type="button" class="switch' + (v ? ' is-on' : '') + '" role="switch"' +
        ' aria-checked="' + (v ? 'true' : 'false') + '" aria-labelledby="' + labelledby + '"' +
        ' data-action="toggle-field" data-path="' + esc(f.path) + '"><span class="switch-dot"></span></button>'
    }
    if (f.type === 'select') {
      var opts = (f.options || []).map(function (o) {
        return '<option value="' + esc(o.value) + '"' + (String(o.value) === String(v) ? ' selected' : '') + '>' + esc(o.label) + '</option>'
      }).join('')
      return '<select id="' + id + '" class="ctl select" data-field="' + esc(f.path) + '" data-kind="select" aria-labelledby="' + labelledby + '">' + opts + '</select>' +
        (f.unit ? '<span class="unit">' + esc(f.unit) + '</span>' : '')
    }
    if (f.type === 'list') {
      var arr = Array.isArray(v) ? v : []
      return '<input id="' + id + '" class="ctl input" type="text" data-field="' + esc(f.path) + '" data-kind="list" aria-labelledby="' + labelledby + '"' +
        ' value="' + esc(arr.join(', ')) + '" placeholder="' + esc(f.placeholder || '用逗号分隔') + '">'
    }
    if (f.type === 'windows') return windowsControl(f, v)
    return '<input id="' + id + '" class="ctl input" type="text" data-field="' + esc(f.path) + '" data-kind="text" aria-labelledby="' + labelledby + '"' +
      ' value="' + esc(v == null ? '' : v) + '" placeholder="' + esc(f.placeholder || '') + '">'
  }

  function windowsControl(f, v) {
    var rows = Array.isArray(v) ? v : []
    var html = '<div class="windows">'
    rows.forEach(function (seg, i) {
      html += '<div class="window-row">' +
        '<input class="time-input" type="time" data-field="' + esc(f.path) + '" data-kind="windows" data-window="' + i + '" data-side="start"' +
        ' value="' + esc(seg && seg[0] || '') + '" aria-label="第 ' + (i + 1) + ' 段开始">' +
        '<span class="window-dash">至</span>' +
        '<input class="time-input" type="time" data-field="' + esc(f.path) + '" data-kind="windows" data-window="' + i + '" data-side="end"' +
        ' value="' + esc(seg && seg[1] || '') + '" aria-label="第 ' + (i + 1) + ' 段结束">' +
        (rows.length > 1 ? '<button type="button" class="mini-btn danger" data-action="remove-window" data-window-path="' + esc(f.path) + '" data-index="' + i + '">删除</button>' : '') +
        '</div>'
    })
    html += rows.length < 4
      ? '<div><button type="button" class="mini-btn" data-action="add-window" data-window-path="' + esc(f.path) + '">+ 加一段</button></div>'
      : '<p class="field-hint">最多 4 段。</p>'
    html += '</div>'
    return html
  }

  function isWideField(f) { return Boolean(f.wide || f.type === 'windows' || f.type === 'list') }

  function fieldHtml(f) {
    var v = getPath(state.settings.values, f.path)
    var err = state.settings.errors[f.path] || ''
    var wide = isWideField(f)
    var id = 'lbl-' + slugPath(f.path)
    return '<div class="field-row" data-row="' + esc(f.path) + '" data-type="' + esc(f.type) + '"' + (wide ? ' data-wide="1"' : '') + '>' +
      '<div class="field-main"><span class="field-label" id="' + id + '">' + esc(uiText(f.label)) + '</span>' +
      (f.hint ? '<p class="field-hint">' + esc(uiText(f.hint)) + '</p>' : '') +
      '</div>' +
      '<div class="field-control">' + controlHtml(f, v) + '</div>' +
      '<p class="field-error" data-error="' + esc(f.path) + '"' + (err ? '' : ' hidden') + '>' + esc(err) + '</p>' +
      '</div>'
  }

  function groupHtml(g) {
    return '<section class="card set-group">' +
      '<div class="card-head"><h2 class="card-title">' + esc(g.title) + '</h2></div>' +
      (g.note ? '<p class="set-group-note">' + esc(uiText(g.note)) + '</p>' : '') +
      '<div class="card-body">' + (g.fields || []).slice()
        .sort(function (a, b) { return (isWideField(a) ? 1 : 0) - (isWideField(b) ? 1 : 0) })
        .map(fieldHtml).join('') + '</div>' +
      '</section>'
  }

  function saveBarHtml(n) {
    return '<div class="save-bar" id="save-bar">' +
      '<div class="save-info"><span class="save-count" id="save-count">' + (n ? n + ' 项未保存' : '没有未保存的改动') + '</span>' +
      '<span class="save-hint">环境参数</span>' +
      '<span class="save-error" id="save-error" role="alert"></span></div>' +
      '<div class="actions">' +
      '<button class="btn" type="button" data-action="discard" id="discard-btn"' + (n ? '' : ' disabled') + '>放弃</button>' +
      '<button class="btn btn-primary" type="button" data-action="save" id="save-btn"' + (n ? '' : ' disabled') + '>保存</button>' +
      '</div></div>'
  }

  function runtimeCardHtml(meta) {
    var ovMeta = get('meta')(state.lastOverview || {}, {}) || {}
    var rows = [
      ['插件版本', (meta.version || ovMeta.version) ? 'v' + (meta.version || ovMeta.version) : ''],
      ['运行模式', '大肥鱼插件'],
      ['数据目录', meta.root || ovMeta.root || ''],
      ['配置状态', meta.broken ? '配置损坏，保存已停用' : meta.fresh ? '默认值' : '已加载'],
      ['原文来源', meta.archiveProvider ? meta.archiveProvider.label + (meta.archiveProvider.available ? '' : '（未接）') : ''],
      ['这一页生成于', ovMeta.generatedAt ? fmtFull(ovMeta.generatedAt) : '']
    ]
    return '<section class="card"><div class="card-head"><h2 class="card-title">运行环境</h2>' +
      '<span class="card-sub">只读</span></div><div class="card-body">' +
      rows.map(function (r) {
        var empty = !r[1]
        return '<div class="setting-row"><span class="setting-key">' + esc(r[0]) + '</span>' +
          '<span class="setting-val"' + (empty ? ' data-empty="1"' : '') + '>' + (empty ? '—' : esc(r[1])) + '</span></div>'
      }).join('') +
      '</div></section>'
  }

  function helpCardHtml() {
    return '<section class="card"><div class="card-head"><h2 class="card-title">关于这个观测站</h2>' +
      '</div><div class="card-body">' +
      '<div class="actions" style="margin-top:14px">' +
      '<button class="btn" type="button" data-action="open-dsh">' + icon('external') + '打开 DSH</button>' +
      '</div></div></section>'
  }

  function archiveCandidatesHtml() {
    var a = state.archiveImport || {}
    if (a.error) return '<p class="field-hint">' + esc(a.error) + '</p>'
    if (!a.candidates) return ''
    if (!a.candidates.length) return '<p class="field-hint">没有找到可导入的旧会话。</p>'
    var running = a.job && a.job.status === 'running'
    return '<div style="max-height:300px;overflow:auto;margin-top:10px">' +
      a.candidates.map(function (c) {
        var when = c.mtime ? new Date(c.mtime).toLocaleString('zh-CN', { hour12: false }) : ''
        var meta = [when, c.bytes ? (c.bytes / 1024).toFixed(1) + ' KB' : '', c.importedSeq ? '已导到第 ' + c.importedSeq + ' 轮' : '未导入']
          .filter(Boolean).join(' · ')
        return '<label class="setting-row" style="align-items:flex-start;gap:8px">' +
          '<input type="checkbox" data-session="' + esc(c.sessionId) + '"' + (c.current || running ? ' disabled' : '') + ' style="margin-top:4px">' +
          '<span style="min-width:0"><strong>' + esc(c.sessionId) + '</strong><br>' +
          '<span class="field-hint">' + esc(meta) + (c.current ? ' · 当前书房，已在实时写，不重复导' : '') + '</span></span>' +
          '</label>'
      }).join('') + '</div>'
  }

  function scanArchiveCandidates() {
    state.archiveImport.busy = true
    state.archiveImport.error = ''
    paintSettings()
    api('archive/candidates', true).then(function (data) {
      state.archiveImport.candidates = data.candidates || []
      state.archiveImport.busy = false
      paintSettings()
    }, function (err) {
      state.archiveImport.busy = false
      state.archiveImport.error = err.message || '读取候选失败'
      paintSettings()
    })
  }

  function loadArchiveUsage() {
    if (IS_DEMO || archiveUsageLoading) return
    archiveUsageLoading = true
    state.archiveUsageError = ''
    api('archive/usage', true).then(function (data) {
      archiveUsageLoading = false
      state.archiveUsage = data
      if (state.route === 'settings') paintSettings()
    }, function (err) {
      archiveUsageLoading = false
      state.archiveUsageError = (err && err.message) || '读取失败'
      if (state.route === 'settings') paintSettings()
    })
  }

  function stopArchivePoll() {
    if (archivePollTimer) {
      clearTimeout(archivePollTimer)
      archivePollTimer = null
    }
  }

  function pollArchiveJob(jobId) {
    stopArchivePoll()
    function tick() {
      var cur = state.archiveImport.job
      if (!cur || cur.id !== jobId) return
      api('archive/import/' + encodeURIComponent(jobId), true).then(function (data) {
        var job = data.job || null
        if (!job) throw new Error('任务不见了')
        state.archiveImport.job = job
        if (job.status === 'running') {
          state.archiveImport.busy = true
          paintSettings()
          archivePollTimer = setTimeout(tick, 700)
          return
        }
        state.archiveImport.busy = false
        if (job.status === 'done') {
          state.archiveImport.result = '导入完成：' + job.imported + ' 轮；失败 ' + job.failed.length + ' 个会话。'
          state.archiveImport.error = ''
        } else if (job.status === 'cancelled') {
          state.archiveImport.result = '已取消；已经写进去的轮次保留。'
          state.archiveImport.error = ''
        } else if (job.status === 'partial') {
          state.archiveImport.result = '部分完成：已导入 ' + (Number(job.imported) || 0) + ' 轮，失败 ' + ((job.failed && job.failed.length) || 0) + ' 个会话。'
          state.archiveImport.error = job.error || ''
        } else {
          state.archiveImport.error = job.error || '导入失败'
        }
        loadArchiveUsage()
        api('archive/candidates', true).then(function (fresh) {
          state.archiveImport.candidates = fresh.candidates || []
          paintSettings()
        }, function () { paintSettings() })
      }, function (err) {
        state.archiveImport.busy = false
        state.archiveImport.error = err.message || '读取导入进度失败'
        paintSettings()
      })
    }
    tick()
  }

  function importArchiveSelected() {
    var ids = $$('#archive-candidates input[data-session]:checked').map(function (el) { return el.getAttribute('data-session') })
    if (!ids.length) { toast('先勾要导入的旧会话'); return }
    if (!window.confirm('把勾选的 ' + ids.length + ' 个旧会话原话补进档案？重复的轮次会自动跳过。')) return
    state.archiveImport.busy = true
    state.archiveImport.error = ''
    state.archiveImport.result = ''
    paintSettings()
    var sceneEl = document.getElementById('archive-scene')
    postJson('archive/import', { sessionIds: ids, scene: (sceneEl && sceneEl.value) || 'auto' }).then(function (data) {
      if (!data.ok) throw new Error(data.error || '导入没启动')
      state.archiveImport.job = data.job || { id: data.jobId, status: 'running', total: ids.length, done: 0, imported: 0, failed: [] }
      paintSettings()
      pollArchiveJob(data.jobId)
    }).catch(function (err) {
      state.archiveImport.busy = false
      state.archiveImport.error = err.message || '导入失败'
      paintSettings()
    })
  }

  function cancelArchiveImport() {
    var job = state.archiveImport.job
    if (!job || job.status !== 'running') return
    postJson('archive/import/' + encodeURIComponent(job.id) + '/cancel', {}).then(function (data) {
      if (data.job) state.archiveImport.job = data.job
      paintSettings()
    }, function (err) {
      toast(err.message || '取消失败')
    })
  }

  function rebuildArchiveIndex() {
    postJson('archive/rebuild', {}).then(function (data) {
      toast('索引重建好了：' + (data.frames || 0) + ' 帧')
      loadArchiveUsage()
    }, function (err) {
      toast(err.message || '重建索引失败')
    })
  }

  function archiveImportCardHtml() {
    var a = state.archiveImport || {}
    var u = state.archiveUsage
    var job = a.job
    var running = job && job.status === 'running'
    var count = a.candidates ? a.candidates.filter(function (c) { return !c.current }).length : 0
    var usage = u
      ? ('已存 ' + (u.bytes / 1024 / 1024).toFixed(2) + ' MB · ' + u.frames + ' 帧 · ' + u.sessions + ' 个会话' +
        (u.overLimit ? '（超过 ' + u.maxMB + ' MB 提醒线；不会自动删）' : ''))
      : (state.archiveUsageError ? '占用读取失败：' + state.archiveUsageError : '正在读取占用…')
    var progress = ''
    if (running) {
      var done = Number(job.done) || 0
      var total = Number(job.total) || 0
      var imported = (Number(job.imported) || 0) + (Number(job.currentImported) || 0)
      progress = '<p class="field-hint" style="margin-top:8px">正在导入：第 ' + Math.min(done + 1, total) + ' / ' + total +
        ' 个会话' + (job.current ? '（' + esc(String(job.current).slice(0, 18)) + '）' : '') +
        '，已导入 ' + imported + ' 轮' +
        (job.failed && job.failed.length ? '，失败 ' + job.failed.length + ' 个' : '') + '。</p>' +
        '<div class="actions" style="margin-top:6px"><button class="btn" type="button" data-action="archive-cancel">取消导入</button></div>'
    }
    var failedList = job && job.failed && job.failed.length
      ? '<ul class="field-hint" style="margin-top:4px">' + job.failed.slice(0, 20).map(function (f) {
        return '<li>' + esc(String(f.sessionId || '').slice(0, 24)) + '：' + esc(f.error || '失败') + '</li>'
      }).join('') + '</ul>'
      : ''
    return '<section class="card"><div class="card-head"><h2 class="card-title">旧会话导入</h2>' +
      '<span class="card-sub">只补以前没记的</span></div><div class="card-body">' +
      '<p class="field-hint">把以前 DSH 会话里的原话补进档案。默认不选；只勾你确认要留下的。' +
      '当前书房不重复导，重复导入同一轮会自动跳过。一次最多 20 个。导入在后台跑，可以取消。</p>' +
      '<p class="field-hint" style="margin-top:6px">' + esc(usage) + '<br>' +
      '档案在本机数据文件夹的 archive/ 下（通常是 ~/.dsh-fish/archive/）；只增不删，要清理先导出。</p>' +
      '<div class="actions" style="margin-top:10px">' +
      '<button class="btn" type="button" data-action="archive-scan"' + (running ? ' disabled' : '') + '>' + (a.busy && !a.candidates ? '读取中…' : '读取候选') + '</button>' +
      '<label class="field-label" for="archive-scene">这一批的来源</label><select class="btn" id="archive-scene" ' + (running ? 'disabled' : '') + '><option value="auto">自动判断</option><option value="desk">书房</option><option value="private">私聊</option><option value="group">群聊</option><option value="external">外部/转述</option><option value="unknown">来源不明</option></select>' +
      (a.candidates ? '<button class="btn btn-primary" type="button" data-action="archive-import"' + (running ? ' disabled' : '') + '>导入勾选的会话</button>' : '') +
      '<a class="btn" href="' + BASE + 'api/archive/export" download>导出全部原文（JSONL）</a>' +
      '<button class="btn" type="button" data-action="archive-rebuild">重建索引</button>' +
      (state.archiveUsageError && !u ? '<button class="btn" type="button" data-action="archive-usage-retry">重试读取占用</button>' : '') +
      (a.candidates ? '<span class="field-hint">共 ' + count + ' 个可导入（不含当前书房）</span>' : '') +
      '</div>' + progress + failedList +
      (a.result ? '<p class="field-hint" style="margin-top:8px">' + esc(a.result) + '</p>' : '') +
      (a.error ? '<p class="field-hint" style="margin-top:8px;color:var(--bad)">' + esc(a.error) + '</p>' : '') +
      '<div id="archive-candidates">' + archiveCandidatesHtml() + '</div>' +
      '</div></section>'
  }

  function settingsFormHtml() {
    var groups = state.settings.schema || []
    var meta = state.settings.meta || {}
    var n = changedFields().length
    return '<div class="notice settings-note">' + icon('lock') +
      '<div><p><strong>环境设置</strong></p><p>作息、配额、记忆预算、上网与备份。</p></div></div>' +
      (meta.broken ? '<div class="notice">' + icon('alert') + '<p>配置文件损坏。请修复后重新读取，保存已停用。</p></div>' : '') +
      (state.settings.dropped && state.settings.dropped.length
        ? '<div class="notice">' + icon('alert') + '<div><p><strong>这些工具名在这台机器上不存在，保存时被丢弃：</strong></p><p>' +
          state.settings.dropped.map(function (n) { return '<code>' + esc(n) + '</code>' }).join('、') + '</p></div></div>'
        : '') +
      saveBarHtml(n) +
      memoryProviderHtml() +
      '<fieldset class="settings-groups" id="settings-groups" style="margin:0;padding:0;border:0;min-width:0"' + (state.settings.saving || meta.broken ? ' disabled' : '') + '>' + groups.map(groupHtml).join('') + '</fieldset>' +
      archiveImportCardHtml() +
      runtimeCardHtml(meta) + helpCardHtml()
  }

  function paintSettings() {
    var view = document.getElementById('view')
    if (!view) return
    view.innerHTML = '<div class="page">' + settingsFormHtml() + '</div>'
    updateSaveBar()
  }

  function memoryProviderHtml() {
    var p = state.memoryProvider
    var reading = state.memoryProviderLoading && !p
    var err = state.memoryProviderError
    // 读失败只在下面带「重试」的那一行说一次。
    var status = err && !p
      ? ''
      : reading
        ? '正在读取记忆后端…'
        : (p?.paused ? '记忆迁移未完成' : p?.connected ? '已连接 ' + esc(p.provider) : p?.detected ? '已识别兼容的记忆后端' : '未检测到兼容的记忆后端')
    return '<section class="card set-group memory-backend"><div class="card-head"><h2 class="card-title">日常记忆</h2></div><div class="card-body">' +
      '<label class="field-row"><span class="field-label">记忆后端</span><select class="ctl select" data-action="memory-provider"' + (!p ? ' disabled' : '') + '>' +
      '<option value="native"' + (p?.backend === 'native' ? ' selected' : '') + '>fish 自带记忆</option>' +
      (p?.providers || []).map(function (row) { return '<option value="' + esc(row.id) + '"' + (p?.backend === row.id ? ' selected' : '') + (!row.compatible ? ' disabled' : '') + '>' + esc(row.label) + '</option>' }).join('') + '</select></label>' +
      (status ? '<p role="status">' + status + '</p>' : '') +
      (err ? '<p role="alert">读不到记忆后端状态：' + esc(err) + '</p><button type="button" class="btn btn-sm" data-action="memory-provider-reload">重试</button>' : '') +
      (p?.transfer?.phase === 'complete' ? '<p>已迁移 ' + p.transfer.count + ' 条记忆，备份：' + esc(p.transfer.backup) + '</p>' : '') +
      (p?.paused && p?.transfer ? '<button type="button" class="btn btn-sm" data-action="memory-provider-retry">重试迁移</button>' : '') +
      (p?.paused && p?.transfer ? '<button type="button" class="btn btn-sm" data-action="memory-provider-abandon">放弃迁移，回到自带记忆</button>' : '') +
      (p?.paused ? '<button type="button" class="btn btn-sm" data-action="memory-provider-resume">只解除暂停（不恢复数据）</button>' : '') +
      (p && p.backend !== 'native' ? '<p>已批准工具：' + ((p.approvedTools && p.approvedTools[p.backend]) || []).map(esc).join('、') + '</p><button type="button" class="btn btn-sm" data-action="memory-provider-approve">刷新工具授权</button>' : '') +
      (p?.requests || []).map(function (r) {
        return '<div class="memory-request"><h3>插件请求：' + esc(r.label) + ' → ' + esc(r.backend) + '</h3>' +
          '<p>备份目录：' + esc(r.backupDir) + '</p>' +
          '<p>要放行的工具：' + (r.tools && r.tools.length ? r.tools.map(esc).join('、') : '无') + '</p>' +
          '<button type="button" class="btn btn-sm" data-action="memory-request-confirm" data-id="' + esc(r.id) + '">确认' + (r.kind === 'disconnect' ? '断开' : '连接') + '</button>' +
          '<button type="button" class="btn btn-sm" data-action="memory-request-deny" data-id="' + esc(r.id) + '">拒绝</button></div>'
      }).join('') +
      (p?.lastError ? '<p role="alert">' + esc(p.lastError) + '</p>' : '') + '</div></section>'
  }

  document.addEventListener('change', function (event) {
    if (event.target?.getAttribute('data-action') !== 'memory-provider') return
    var backend = event.target.value
    event.target.value = state.memoryProvider?.backend || 'native'
    changeMemoryProvider(backend)
  })

  document.addEventListener('click', function (event) {
    if (event.target?.getAttribute('data-action') === 'memory-provider-retry') changeMemoryProvider(state.memoryProvider?.transfer?.to)
    if (event.target?.getAttribute('data-action') === 'memory-provider-abandon') abandonMemoryProvider()
    if (event.target?.getAttribute('data-action') === 'memory-provider-resume') memoryAction('resume')
    if (event.target?.getAttribute('data-action') === 'memory-provider-approve') changeMemoryProvider(state.memoryProvider?.backend)
    if (event.target?.getAttribute('data-action') === 'memory-request-confirm') memoryAction('confirm', event.target.getAttribute('data-id'))
    if (event.target?.getAttribute('data-action') === 'memory-request-deny') memoryAction('deny', event.target.getAttribute('data-id'))
  })

  function memoryAction(action, requestId) {
    var ask = action === 'confirm' ? '确认这条插件请求？会按事务迁移日常记忆，并只放行上面列出的工具。' : action === 'deny' ? '拒绝这条插件请求？' : '只解除暂停、不恢复数据？日常记忆仍以插件或备份那边为准。'
    if (!window.confirm(ask)) return
    fetch(BASE.replace(/dsh-fish-webui\/$/, 'dsh-fish/') + 'memory-provider', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-fish-webui': '1' }, body: JSON.stringify({ action: action, requestId: requestId }) })
      .then(function (response) { return response.json().then(function (data) { if (!response.ok) throw new Error(data.error || '操作失败'); return data }) })
      .then(function (data) { state.memoryProvider = data; paintSettings() })
      .catch(function (error) { window.alert(error.message); loadMemoryProvider() })
  }

  function abandonMemoryProvider() {
    if (!window.confirm('放弃这次没做完的迁移，回到 fish 自带记忆？会先按校验过的备份恢复日常记忆，再解冻。迁移目标里那份副本不会被删除。')) return
    fetch(BASE.replace(/dsh-fish-webui\/$/, 'dsh-fish/') + 'memory-provider', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-fish-webui': '1' }, body: JSON.stringify({ action: 'abandon' }) })
      .then(function (response) { return response.json().then(function (data) { if (!response.ok) throw new Error(data.error || '放弃迁移失败'); return data }) })
      .then(function (data) { state.memoryProvider = data; paintSettings() })
      .catch(function (error) { window.alert(error.message); loadMemoryProvider() })
  }

  function changeMemoryProvider(backend) {
    var row = (state.memoryProvider?.providers || []).filter(function (item) { return item.id === backend })[0]
    var approvedTools = backend === 'native' ? [] : (row?.tools || []).slice()
    var tools = approvedTools.length ? '\n会放行的工具：' + approvedTools.join('、') : '\n不会放行任何工具。'
    if (!backend || !window.confirm((backend === 'native' ? '迁回 fish 并断开？' : '连接记忆后端？') + '先保存并验证备份，再迁移日常记忆；校验目标后删除源端副本。两边一起生效。成长账本、身份和原文档案继续保留。' + tools)) return
    fetch(BASE.replace(/dsh-fish-webui\/$/, 'dsh-fish/') + 'memory-provider', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-fish-webui': '1' }, body: JSON.stringify({ backend: backend, confirmed: true, approvedTools: approvedTools }) })
      .then(function (response) { return response.json().then(function (data) { if (!response.ok) throw new Error(data.error || '连接失败'); return data }) })
      .then(function (data) { state.memoryProvider = data; paintSettings() })
      .catch(function (error) { window.alert(error.message); loadMemoryProvider() })
  }

  function loadMemoryProvider() {
    if (IS_DEMO) return
    state.memoryProviderLoading = true
    state.memoryProviderError = ''
    if (state.route === 'settings') paintSettings()
    fetch(BASE.replace(/dsh-fish-webui\/$/, 'dsh-fish/') + 'memory-provider', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (response) {
        return response.json().catch(function () { return {} }).then(function (data) {
          if (!response.ok) throw new Error(data.error || '读取连接状态失败')
          return data
        })
      })
      .then(function (data) {
        state.memoryProviderLoading = false
        state.memoryProviderError = ''
        state.memoryProvider = data
        if (state.route === 'settings') paintSettings()
      })
      .catch(function (error) {
        state.memoryProviderLoading = false
        state.memoryProviderError = (error && error.message) || '读取失败'
        if (state.route === 'settings') paintSettings()
      })
  }

  function updateSaveBar() {
    var count = document.getElementById('save-count')
    var save = document.getElementById('save-btn')
    var discard = document.getElementById('discard-btn')
    if (!count && !save) return
    var n = changedFields().length
    var errors = validateSettings()
    var errCount = Object.keys(errors).length
    if (count) count.textContent = n === 0 ? '没有未保存的改动' : n + ' 项未保存' + (errCount ? ' · ' + errCount + ' 处要改' : '')
    if (save) {
      save.disabled = n === 0 || errCount > 0 || state.settings.saving
      save.textContent = state.settings.saving ? '保存中…' : '保存'
    }
    if (discard) discard.disabled = n === 0 || state.settings.saving
    var fields = document.getElementById('settings-groups')
    if (fields) fields.disabled = state.settings.saving || state.settings.meta.broken === true
    $$('[data-row]').forEach(function (row) {
      var path = row.getAttribute('data-row')
      var el = row.querySelector('[data-error]')
      if (!el) return
      var msg = errors[path] || ''
      el.textContent = msg
      if (msg) el.removeAttribute('hidden')
      else el.setAttribute('hidden', '')
    })
  }

  function afterFieldChange() {
    state.settings.confirmed = {}
    updateSaveBar()
  }

  function setFieldValue(path, fn) {
    var cur = getPath(state.settings.values, path)
    setPath(state.settings.values, path, fn(cur))
    afterFieldChange()
  }

  function buildPatch() {
    var patch = {}
    changedFields().forEach(function (f) {
      var v = getPath(state.settings.values, f.path)
      if (f.type === 'number') v = Number(v)
      if (f.type === 'select') {
        var opts = f.options || []
        for (var i = 0; i < opts.length; i++) if (String(opts[i].value) === String(v)) { v = opts[i].value; break }
      }
      if (f.type === 'list') v = (Array.isArray(v) ? v : []).map(String).filter(Boolean)
      patch[f.path] = v
    })
    return patch
  }

  function postSettings(body) {
    return fetch(BASE + 'api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fish-webui': '1', accept: 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { return null }).then(function (json) { return { status: res.status, json: json } })
    })
  }

  function finishSave(next) {
    var merged = next ? mergeDeep(clone(state.settings.values), next) : clone(state.settings.values)
    state.settings.values = merged
    state.settings.original = clone(merged)
    state.settings.errors = {}
    if (IS_DEMO && DEMO && DEMO.settings) DEMO.settings.values = clone(merged)
  }

  function saveError(message) {
    var el = document.getElementById('save-error')
    if (el) el.textContent = message || ''
    toast(message || '保存失败')
  }

  function doSave(extra) {
    if (state.settings.saving) return
    var patch = buildPatch()
    if (!Object.keys(patch).length) return
    if (IS_DEMO) {
      state.settings.saving = true
      updateSaveBar()
      setTimeout(function () {
        var next = clone(state.settings.values)
        Object.keys(patch).forEach(function (key) { setPath(next, key, patch[key]) })
        finishSave(next)
        state.settings.saving = false
        if (state.route === 'settings' && state.settings.schema) paintSettings()
        toast('已保存（演示，不写盘）')
      }, 320)
      return
    }
    state.settings.saving = true
    updateSaveBar()
    postSettings(Object.assign({ patch: patch, strictTools: true }, state.settings.confirmed || {}, extra || {})).then(function (res) {
      var json = res.json || {}
      state.settings.saving = false
      if (res.status >= 200 && res.status < 300 && json.ok === true && json.config) {
        finishSave(json.config || json.values)
        state.settings.dropped = Array.isArray(json.droppedTools) ? json.droppedTools : []
        cache = {}
        toast('设置已保存')
        if (state.route === 'settings' && state.settings.schema) paintSettings()
        return
      }
      updateSaveBar()
      if (json.needConfirm) return openModal('danger', json.error || '这项改动需要再确认一次。')
      if (json.shrinking) return openModal('shrink', json.error || '这次提交会缩小白名单。', json.removed || [])
      saveError(apiError({ status: res.status }, json))
    }, function (err) {
      state.settings.saving = false
      updateSaveBar()
      saveError('连不上设置接口：' + (err && err.message ? err.message : '网络错误'))
    })
  }

  function requestSave() {
    state.settings.confirmed = {}
    var errors = validateSettings()
    if (Object.keys(errors).length) {
      updateSaveBar()
      toast('先改掉标红的地方')
      var first = document.querySelector('.field-error:not([hidden])')
      if (first) first.scrollIntoView({ block: 'center' })
      return
    }
    if (!changedFields().length) return
    var danger = changedFields().filter(function (f) {
      return f.confirm && getPath(state.settings.values, f.path)
    })
    if (danger.length) {
      openModal('danger', '即将启用：' +
        danger.map(function (f) { return '「' + f.label + '」' }).join('、') + '。确定继续保存？')
      return
    }
    doSave({})
  }

  /* ---------- 确认弹层 ---------- */
  function openModal(kind, message, removed) {
    modalFocus = document.activeElement
    state.settings.modal = { kind: kind, message: message, removed: removed || [] }
    var host = document.getElementById('modal-root')
    if (!host) {
      host = document.createElement('div')
      host.id = 'modal-root'
      document.body.appendChild(host)
    }
    var list = kind === 'shrink' && (removed || []).length
      ? '<ul>' + removed.map(function (n) { return '<li><code>' + esc(n) + '</code></li>' }).join('') + '</ul>'
      : ''
    host.innerHTML = '<div class="modal-backdrop">' +
      '<div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="modal-title" aria-describedby="modal-body">' +
      '<h3 id="modal-title">' + (kind === 'shrink' ? '白名单要变短' : '保存前确认') + '</h3>' +
      '<div class="modal-body" id="modal-body"><p>' + esc(message) + '</p>' +
      (kind === 'shrink' ? '<p>继续会把这些工具名一并删掉：</p>' + list : '') +
      '</div>' +
      '<div class="modal-actions">' +
      '<button class="btn" type="button" data-action="close-modal">取消</button>' +
      '<button class="btn btn-primary" type="button" data-action="confirm-save">' +
      (kind === 'shrink' ? '仍然保存' : '继续保存') + '</button>' +
      '</div></div></div>'
    var shell = document.querySelector('.shell')
    if (shell) shell.inert = true
    var btn = host.querySelector('[data-action="confirm-save"]')
    if (btn) btn.focus()
  }

  function closeModal() {
    state.settings.modal = null
    var host = document.getElementById('modal-root')
    if (host) host.innerHTML = ''
    var shell = document.querySelector('.shell')
    if (shell) shell.inert = false
    if (modalFocus && modalFocus.isConnected) modalFocus.focus()
    modalFocus = null
  }

  function confirmModal() {
    var modal = state.settings.modal
    if (!modal) return
    var kind = modal.kind
    closeModal()
    state.settings.confirmed = Object.assign(state.settings.confirmed || {}, kind === 'shrink' ? { allowShrink: 'confirm' } : { confirmDanger: true })
    doSave()
  }

  /* ---------- 路由与渲染 ---------- */
  function routeOf() {
    var h = String(location.hash || '').replace(/^#\/?/, '')
    var p = h.split('?')[0]
    return Object.prototype.hasOwnProperty.call(ROUTES, p) ? p : 'overview'
  }

  function setChrome(route) {
    var meta = ROUTES[route]
    var kicker = $('#page-kicker')
    var title = $('#page-title')
    if (kicker) kicker.textContent = meta.kicker
    if (title) title.textContent = meta.title
    document.title = meta.title + ' · 大肥鱼观测站'
    $$('#nav .nav-item').forEach(function (a) {
      var on = a.getAttribute('data-route') === route
      a.classList.toggle('is-active', on)
      if (on) a.setAttribute('aria-current', 'page')
      else a.removeAttribute('aria-current')
    })
  }

  function setMode(text, tone) {
    var pill = $('#mode-pill')
    var label = $('#mode-text')
    if (label) label.textContent = text
    if (pill) {
      if (tone) pill.setAttribute('data-tone', tone)
      else pill.removeAttribute('data-tone')
    }
  }

  function syncMode() {
    if (IS_DEMO) setMode('演示数据', 'demo')
    else setMode('实时数据', 'live')
  }

  function render(force) {
    var route = routeOf()
    var token = ++renderSeq
    state.route = route
    closeModal()
    setChrome(route)
    var view = $('#view')
    if (!view) return
    view.innerHTML = skeletonHtml()
    view.setAttribute('aria-busy', 'true')

    ROUTES[route].load(force).then(function (html) {
      if (token !== renderSeq) return
      view.innerHTML = '<div class="page' + (route === 'map' ? ' page-map' : '') + '">' + html + '</div>'
      view.removeAttribute('aria-busy')
      afterRender(route)
      syncMode()
      var version = get('meta.version')(state.lastOverview || {}, '') || state.settings.meta.version
      if (version) {
        var v = $('#side-version')
        if (v) v.textContent = 'v' + version
      }
    }).catch(function (err) {
      if (token !== renderSeq) return
      view.innerHTML = '<div class="page">' + errorHtml(err) + '</div>'
      view.removeAttribute('aria-busy')
      setMode('读取失败', 'error')
      var btn = $('#retry')
      if (btn) btn.addEventListener('click', function () { render(true) })
    })
  }

  function afterRender(route) {
    if (route === 'map' && !IS_DEMO) bindMap()
    if (route === 'overview' || route === 'data' || route === 'settings') rememberOverview()
    if (route === 'settings' && !state.settings.schema) fillSettingsFallback()
  }

  function fillSettingsFallback() {
    var box = document.getElementById('settings-fallback')
    if (!box) return
    Promise.all([
      api('overview').catch(function (err) { return { __error: err } }),
      api('config').catch(function (err) { return { __error: err } })
    ]).then(function (pair) {
      var target = document.getElementById('settings-fallback')
      if (!target) return
      if (pair[0].__error) {
        target.innerHTML = errorHtml(pair[0].__error)
        return
      }
      target.innerHTML = '<div class="settings-grid">' + settingsReadonlyHtml(pair[0], pair[1]) + '</div>'
    })
  }

  // 记住最近一次 overview，给版本号与后续页面复用（不强依赖）
  function rememberOverview() {
    var key = 'overview'
    if (cache[key] && cache[key].value) state.lastOverview = cache[key].value
  }

  function bindMap() {
    var frame = $('.map-frame')
    if (!frame) return
    $$('[data-action="map-theme"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var theme = btn.getAttribute('data-theme')
        if (!theme || theme === state.mapTheme) return
        state.mapTheme = theme
        $$('[data-action="map-theme"]').forEach(function (b) {
          var on = b.getAttribute('data-theme') === theme
          b.classList.toggle('is-active', on)
          b.setAttribute('aria-pressed', String(on))
        })
        frame.src = mapSrc()
      })
    })
  }

  /* ---------- 事件绑定 ---------- */
  document.addEventListener('click', function (e) {
    var target = e.target
    if (!target || !target.closest) return
    var el = target.closest('[data-action]')
    if (!el) return
    var action = el.getAttribute('data-action')
    if (state.settings.saving && ['step', 'toggle-field', 'add-window', 'remove-window', 'discard', 'save'].indexOf(action) >= 0) return

    if (action === 'toggle') {
      var id = el.getAttribute('data-target')
      var body = id ? document.getElementById(id) : null
      if (!body) return
      var clamped = body.classList.toggle('is-clamped')
      el.textContent = clamped ? '展开' : '收起'
      el.setAttribute('aria-expanded', String(!clamped))
      return
    }

    if (action === 'copy') {
      var text = el.getAttribute('data-copy') || ''
      el.classList.add('is-done')
      setTimeout(function () { el.classList.remove('is-done') }, 1200)
      copyText(text).then(function () { toast('路径已复制') }, function () { toast('复制失败，请手动选中') })
      return
    }

    if (action === 'day') {
      var day = el.getAttribute('data-day')
      if (!day) return
      state.diaryDay = day
      $$('.diary-date').forEach(function (b) {
        var on = b.getAttribute('data-day') === day
        b.classList.toggle('is-active', on)
        b.setAttribute('aria-pressed', String(on))
      })
      var paper = $('#diary-paper')
      if (paper) paper.innerHTML = diaryPaperHtml()
      if (!diaryText(day) && !IS_DEMO) {
        var diaryToken = renderSeq
        api('diary?day=' + encodeURIComponent(day)).then(function (result) {
          if (diaryToken !== renderSeq || state.route !== 'diary' || !state.diaryData) return
          if (result.visible === false) { state.diaryData = result; render(true); return }
          if (result.error) throw new Error(result.error)
          state.diaryData.items = (state.diaryData.items || []).filter(function (item) { return item.date !== day })
          state.diaryData.items.push({ date: day, text: result.text || '' })
          var currentPaper = $('#diary-paper')
          if (state.diaryDay === day && currentPaper) currentPaper.innerHTML = diaryPaperHtml()
        }).catch(function (err) { if (diaryToken === renderSeq) toast(err.message || '日记读取失败') })
      }
      return
    }

    if (action === 'type') {
      state.eventType = el.getAttribute('data-type') || 'all'
      applyEventFilter()
      return
    }

    if (action === 'step') {
      var path = el.getAttribute('data-path')
      var delta = Number(el.getAttribute('data-delta')) || 0
      var f = fieldByPath(path)
      if (!f) return
      var cur = Number(getPath(state.settings.values, path))
      if (!isFinite(cur)) cur = f.min != null ? f.min : 0
      var next = cur + delta
      if (f.min != null) next = Math.max(f.min, next)
      if (f.max != null) next = Math.min(f.max, next)
      setPath(state.settings.values, path, next)
      var input = document.getElementById('fld-' + slugPath(path))
      if (input) input.value = String(next)
      afterFieldChange()
      return
    }

    if (action === 'toggle-field') {
      var tpath = el.getAttribute('data-path')
      var on = !getPath(state.settings.values, tpath)
      setPath(state.settings.values, tpath, on)
      el.classList.toggle('is-on', on)
      el.setAttribute('aria-checked', String(on))
      afterFieldChange()
      return
    }

    if (action === 'add-window') {
      // 2026-12-18（审计 3F G22-07）：路径跟着字段 schema 走，别再写死根路径。
      var wpath = el.getAttribute('data-window-path') || 'windows'
      var rows = getPath(state.settings.values, wpath)
      if (!Array.isArray(rows)) rows = []
      if (rows.length >= 4) return
      rows.push(['09:00', '18:00'])
      setPath(state.settings.values, wpath, rows)
      // 2026-12-07（审查报告 P2-4）：加/删作息段等于改了要保存的内容，
      // 上一次为别的改动点过的「确认」不能顺延到这一次（危险改动会因此跳过二次确认）。
      state.settings.confirmed = {}
      paintSettings()
      return
    }

    if (action === 'remove-window') {
      var index = Number(el.getAttribute('data-index'))
      var wpath = el.getAttribute('data-window-path') || 'windows'
      var list = getPath(state.settings.values, wpath)
      if (Array.isArray(list) && list.length > 1) {
        list.splice(index, 1)
        state.settings.confirmed = {}
        paintSettings()
      }
      return
    }

    if (action === 'archive-scan') { scanArchiveCandidates(); return }
    if (action === 'archive-import') { importArchiveSelected(); return }
    if (action === 'archive-cancel') { cancelArchiveImport(); return }
    if (action === 'archive-rebuild') { rebuildArchiveIndex(); return }
    if (action === 'archive-usage-retry') { loadArchiveUsage(); return }
    if (action === 'memory-provider-reload') { loadMemoryProvider(); return }
    if (action === 'save') { requestSave(); return }
    if (action === 'discard') {
      state.settings.values = clone(state.settings.original)
      state.settings.errors = {}
      paintSettings()
      toast('已放弃这次改动')
      return
    }
    if (action === 'open-dsh') {
      var root = BASE.replace(/dsh-fish-webui\/?$/, '')
      try {
        var win = window.open(root || '/', '_blank', 'noopener')
        if (!win) toast('浏览器拦了弹窗，请手动打开 DSH 主界面')
      } catch (err) { toast('打不开新窗口') }
      return
    }
    if (action === 'close-modal') { closeModal(); return }
    if (action === 'confirm-save') { confirmModal(); return }

    if (action === 'about') {
      var panel = $('#about-panel')
      if (!panel) return
      var open = panel.hasAttribute('hidden')
      if (open) panel.removeAttribute('hidden')
      else panel.setAttribute('hidden', '')
      el.setAttribute('aria-expanded', String(open))
      return
    }
  })

  document.addEventListener('input', function (e) {
    if (state.settings.saving) return
    if (!e.target) return
    if (e.target.id === 'event-q') {
      state.eventQuery = e.target.value
      applyEventFilter()
      if (eventsFilterTimer) clearTimeout(eventsFilterTimer)
      eventsFilterTimer = setTimeout(refreshEventsForQuery, 250)
      return
    }
    var el = e.target.closest ? e.target.closest('[data-field]') : null
    if (!el) return
    var path = el.getAttribute('data-field')
    var kind = el.getAttribute('data-kind')
    if (!path || !state.settings.values) return
    if (kind === 'windows') {
      var i = Number(el.getAttribute('data-window'))
      var side = el.getAttribute('data-side') === 'start' ? 0 : 1
      var arr = getPath(state.settings.values, path)
      if (!Array.isArray(arr)) arr = []
      if (!Array.isArray(arr[i])) arr[i] = ['', '']
      arr[i][side] = el.value
      setPath(state.settings.values, path, arr)
    } else if (kind === 'number') {
      setPath(state.settings.values, path, el.value === '' ? '' : Number(el.value))
    } else if (kind === 'list') {
      setPath(state.settings.values, path, el.value.split(/[,，]/).map(function (s) { return s.trim() }).filter(Boolean))
    } else {
      setPath(state.settings.values, path, el.value)
    }
    afterFieldChange()
  })

  document.addEventListener('change', function (e) {
    if (state.settings.saving) return
    var el = e.target && e.target.closest ? e.target.closest('[data-field]') : null
    if (!el) return
    if (el.getAttribute('data-kind') !== 'select') return
    setPath(state.settings.values, el.getAttribute('data-field'), el.value)
    afterFieldChange()
  })

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.settings.modal) closeModal()
    if (e.key === 'Tab' && state.settings.modal) {
      var buttons = $$('#modal-root button')
      if (!buttons.length) return
      var first = buttons[0], last = buttons[buttons.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
  })

  var refresh = $('#refresh-btn')
  if (refresh) {
    refresh.addEventListener('click', function () {
      if (state.settings.saving) return
      if (state.route === 'settings' && changedFields().length && !window.confirm('重新读取会放弃未保存的修改，是否继续？')) return
      cache = {}
      render(true)
    })
  }

  window.addEventListener('hashchange', function () {
    render(false)
    window.scrollTo(0, 0)
  })
  window.addEventListener('beforeunload', function (event) {
    if (!changedFields().length && !state.settings.saving) return
    event.preventDefault()
    event.returnValue = ''
  })

  /* ---------- 启动 ---------- */
  ;(function init() {
    var bootRoute = START_ROUTE
    var routeParam = new URLSearchParams(location.search).get('route')
    if (routeParam && Object.prototype.hasOwnProperty.call(ROUTES, routeParam)) bootRoute = '#/' + routeParam
    if (!location.hash) {
      try { history.replaceState(null, '', bootRoute) } catch (err) { location.hash = bootRoute }
    } else if (!/^#\/(overview|map|diary|events|data|settings)\b/.test(location.hash)) {
      try { history.replaceState(null, '', START_ROUTE) } catch (err) { /* ignore */ }
    }
    syncMode()
    if (IS_DEMO && DEMO && DEMO.overview) {
      state.lastOverview = DEMO.overview
      var sideVersion = $('#side-version')
      if (sideVersion && DEMO.overview.meta && DEMO.overview.meta.version) sideVersion.textContent = 'v' + DEMO.overview.meta.version
    }
    if (IS_DEMO && !DEMO) {
      var view = $('#view')
      if (view) view.innerHTML = '<div class="page">' + errorHtml(new Error('demo-data.js 没有加载：' + 'window.DEMO_DATA 是空的')) + '</div>'
      setMode('演示数据缺失', 'error')
      return
    }
    render(false)
  })()
})()
