    // ---------------------------------------------------------------- 侧栏控制台
    // 2026-12-30：旧「设置 → 大肥鱼」保留；点了按钮才把侧栏控制台注册出来。
    // 外壳几个插件共用，原件在 mochi-fish/fish-sessionless 的 console/console.js；
    // 只装本插件也是完整的一页，装了直播、技能、Telegram 那几个，它们的页面自己并到同一列里。
    // 本仓库这份在原件上加了界面大小三档，并让别的控制台外壳也能提前读到本插件的页面（用户 m01181）。
// ---- 控制台外壳，从 console/console.js 抄来，别在这里改 ----
// 侧栏里的「大肥鱼」控制台：几个插件共用这一份，装了哪几个，都只有一个入口、一个页面。
// 这个文件是原件。各插件的网页脚本里有一份抄好的（两行记号之间），别直接改那份：
// 改这里，把 REV 加一，再跑 node tools/console-sync.mjs。怎么把新插件接进来，看同一个目录里的 README.md。
//
// 每个插件都登记同一个侧栏入口和同一个主页面，只是 priority 不同：DSH 只画数字最小的那个，它卸掉了，下一个自己顶上。
// 外壳越新数字越小，所以几个插件带的版本不一样时，画出来的总是最新的那份。
// 各插件自己的页面登记在 globalThis 上的同一本册子里。册子里只有各插件自己的页面和读数，外壳的东西不放进去，新旧几份外壳都读得懂。
function fishConsole(React) {
  const REV = 2
  const ID = 'mochi-fish'
  const NAME = '大肥鱼'
  const SIZE_KEY = 'mochi-fish.console.size'
  const SIZES = [['compact', '紧凑'], ['standard', '标准'], ['large', '大']]
  const savedSize = () => {
    try { const v = localStorage.getItem(SIZE_KEY); return SIZES.some(([id]) => id === v) ? v : 'standard' } catch { return 'standard' }
  }
  const { createElement: h, useEffect, useRef, useState } = React
  const hub = globalThis[Symbol.for('mochi-fish.console')] ??= { sections: new Map(), listeners: new Set(), at: undefined }
  const tell = () => { for (const f of [...hub.listeners]) f() }
  const listen = f => { hub.listeners.add(f); return () => hub.listeners.delete(f) }

  // ---------------------------------------------------------------- 走到哪一页
  const SAVED = 'mochi-fish.console.at'
  const list = () => [...hub.sections.values()].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
  /** 现在该画哪一页：记着的那页的插件卸掉了，就回总览。只装了一个插件时没有总览，直接是它 */
  function where() {
    if (!hub.at) try { hub.at = JSON.parse(localStorage.getItem(SAVED)) } catch { /* 存不了就每次从总览开始 */ }
    const section = hub.sections.get(hub.at?.section) ?? (hub.sections.size === 1 ? list()[0] : undefined)
    return { section, page: section && (section.pages.find(p => p.id === hub.at?.page) ?? section.pages[0]), query: hub.at?.query }
  }
  /** 去某个插件的某一页，不写就是总览。query 交给那一页自己看 */
  function go(section, page, query) {
    hub.at = { section, page, query }
    try { localStorage.setItem(SAVED, JSON.stringify({ section, page })) } catch { /* 同上 */ }
    tell()
  }

  // ---------------------------------------------------------------- 各插件的状态
  /**
   * 一份会自己刷新的数据：几个地方一起看，只读一次；没人看就不读，窗口藏起来也不读。
   * 做完一个操作用 set 交回新的，正在路上的那次旧读数就作废。
   */
  function feed(load) {
    let snap = { data: undefined, error: '' }
    let [seq, last, timer] = [0, 0, undefined]
    const subs = new Map()
    const page = globalThis.document
    const put = next => { snap = next; for (const f of [...subs.keys()]) f() }
    const set = data => { seq++; last = Date.now(); put({ data, error: '' }) }
    async function pull() {
      const mine = ++seq
      last = Date.now()
      try {
        const data = await load()
        if (mine === seq) put({ data, error: '' })
      } catch (err) { if (mine === seq) put({ ...snap, error: err.message }) }
    }
    function plan() {
      clearTimeout(timer)
      if (!subs.size || page?.hidden) return // 藏起来就停表，再露出来由下面的 visibilitychange 接着排
      timer = setTimeout(async () => { await pull(); plan() }, Math.max(0, last + Math.min(...subs.values()) - Date.now()))
    }
    return {
      get: () => snap, set, pull,
      subscribe(f, every = 60_000) {
        if (!subs.size) page?.addEventListener('visibilitychange', plan)
        subs.set(f, every); plan()
        return () => { subs.delete(f); if (!subs.size) page?.removeEventListener('visibilitychange', plan); plan() }
      },
    }
  }
  /** 在页面里看一份数据，every 是多久刷新一次 */
  function useFeed(source, every) {
    const [, kick] = useState(0)
    useEffect(() => source?.subscribe(() => kick(n => n + 1), every), [source, every])
    return source?.get() ?? { data: undefined, error: '' }
  }
  /** 一句话说清一个插件现在怎样。插件自己的 sum 算不出来，不能拖垮整个控制台 */
  function sumOf(section) {
    try { return section.sum?.(section.feed?.get() ?? { error: '' }) ?? {} } catch (err) { return { tone: 'bad', text: '读不出状态：' + err.message } }
  }
  /** 看着全部插件：有人进来、走了、状态变了，都重画 */
  function useAll(every) {
    const [n, kick] = useState(0)
    useEffect(() => {
      const again = () => kick(x => x + 1)
      return listen(again)
    }, [])
    const now = list()
    const who = now.map(s => s.id).join()
    useEffect(() => {
      const again = () => kick(x => x + 1)
      const offs = now.map(s => s.feed?.subscribe(again, Math.max(every, s.every ?? 0)))
      return () => { for (const off of offs) off?.() }
    }, [who, every, hub.sections, now.map(s => s.key).join()])
    return now
  }

  // ---------------------------------------------------------------- 控件：照 DSH 自己的尺寸和颜色画
  const ICONS = {
    fish: 'M3.500 12c1.700-4 4.800-6.300 8.300-6.300 2.900 0 5.100 1.500 6.500 3.900.9-1 1.800-1.700 2.900-2.100-.7 3-.7 6 0 9-1.100-.4-2-1.100-2.900-2.100-1.400 2.400-3.600 3.900-6.500 3.900C8.300 18.300 5.200 16 3.500 12ZM8.200 10.700v.1M12.800 9.200c1.200 1.700 1.200 3.900 0 5.600',
    home: 'M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z',
    plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4', chevron: 'M9 6l6 6-6 6', refresh: 'M20 5v5h-5M4 19v-5h5M19.700 10A8 8 0 0 0 5.300 7M4.300 14a8 8 0 0 0 14.400 3',
    external: 'M14 4h6v6M20 4 10.500 13.500M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6 6 18',
    good: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM8.500 12.200l2.400 2.400 4.600-5', warn: 'M12 8.500v4.500M12 16v.1M10.600 4.300 3.200 17.200A1.600 1.600 0 0 0 4.600 19.600h14.800a1.600 1.600 0 0 0 1.400-2.400L13.400 4.300a1.600 1.600 0 0 0-2.800 0Z',
  }
  const cls = (...names) => names.filter(Boolean).join(' ')
  /** 图标：给名字，或者直接给 24 格里的一条线 */
  const Icon = ({ name, size = 16, className }) => h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className: cls('mfc-icon', className),
  }, h('path', { d: ICONS[name] ?? name }))
  /** kind：primary 主要的那个，line 普通，quiet 不起眼的，danger 收不回来的 */
  const Button = ({ kind = 'line', size, icon, busy, disabled, href, className, children, ...rest }) => h(href ? 'a' : 'button', {
    ...href ? { href, target: '_blank', rel: 'noreferrer' } : { type: 'button', disabled: disabled || busy }, ...rest,
    className: cls('mfc-btn', 'mfc-btn-' + kind, size === 'sm' && 'mfc-btn-sm', className),
  }, icon && h(Icon, { name: icon, size: 14 }), children)
  const Switch = ({ on, onChange, label, disabled }) => h('button', {
    type: 'button', role: 'switch', className: 'mfc-switch', 'aria-checked': Boolean(on), 'aria-label': label, disabled, 'data-dsh-adapt': 'off', onClick: () => onChange(!on),
  }, h('span'))
  /** tone：good 好着，warn 要留意，bad 坏了，live 正在播，不写就是灰的 */
  const Tag = ({ tone, children }) => h('span', { className: 'mfc-tag', 'data-tone': tone }, children)
  const Dot = ({ tone, children, ...rest }) => h('span', { ...rest, className: 'mfc-dot', 'data-tone': tone }, children)
  /** 一组：小标题在外面，卡片里一行一项 */
  const Group = ({ title, note, action, plain, children, ...rest }) => h('section', { ...rest, className: 'mfc-group' },
    (title || action) && h('div', { className: 'mfc-group-head' }, h('div', null, title && h('h2', null, title), note && h('p', null, note)), action),
    plain ? children : h('div', { className: 'mfc-card' }, children))
  /** 一行：左边说是什么，右边是控件。stack 的控件放到下面占满一行 */
  const Row = ({ title, note, stack, icon, children, ...rest }) => h('div', { ...rest, className: cls('mfc-row', stack && 'mfc-row-stack') },
    icon, (title || note) && h('div', { className: 'mfc-row-text' }, title && h('div', { className: 'mfc-row-title' }, title), note && h('div', { className: 'mfc-row-note' }, note)),
    children && h('div', { className: 'mfc-row-end' }, children))
  /** 一条要人看见的话 */
  const Notice = ({ tone, title, action, children, ...rest }) => h('div', { role: tone === 'bad' ? 'alert' : 'note', ...rest, className: 'mfc-notice', 'data-tone': tone },
    h(Icon, { name: tone === 'good' ? 'good' : 'warn' }), h('div', null, title && h('strong', null, title), children), action)
  const Empty = ({ children }) => h('p', { className: 'mfc-empty' }, children)

  // ---------------------------------------------------------------- 外壳
  /** 一个插件的页面坏了，只坏它自己那一块 */
  class Fence extends (React.Component ?? Object) {
    constructor(props) { super(props); this.state = { error: undefined } }
    static getDerivedStateFromError(error) { return { error } }
    componentDidUpdate(old) { if (old.of !== this.props.of && this.state.error) this.setState({ error: undefined }) }
    render() {
      const { error } = this.state
      return error ? h('div', { className: 'mfc-page' }, h(Notice, { tone: 'bad', title: '这一页画不出来。', action: h(Button, { size: 'sm', onClick: () => this.setState({ error: undefined }) }, '再试一次') }, String(error.message ?? error))) : this.props.children
    }
  }

  const Badge = ({ n }) => n > 0 && h('span', { className: 'mfc-badge' }, n)
  function Nav({ all, at, size, onSize }) {
    const row = (key, { on, icon, title, tail, child, onClick }) => h('button', {
      key, type: 'button', className: cls('mfc-nav-row', child && 'mfc-nav-child'), 'aria-current': on ? 'page' : undefined, onClick,
    }, icon, h('span', { className: 'mfc-nav-title' }, title), tail)
    const pages = s => s.pages.map(p => row(p.id, {
      child: true, on: at.page === p, title: p.title, onClick: () => go(s.id, p.id),
      tail: h(Badge, { n: sumOf(s).todo?.filter(t => t.page === p.id).length }),
    }))
    return h('nav', { className: 'mfc-nav', 'aria-label': NAME + '控制台' },
      h('div', { className: 'mfc-nav-head', 'data-window-drag': true }, '控制台'),
      h('div', { className: 'mfc-nav-list' },
        all.length !== 1 && row('', { on: !at.section, icon: h(Icon, { name: 'home' }), title: '总览', onClick: () => go() }),
        all.map(s => {
          const sum = sumOf(s)
          const [open, many, n] = [at.section === s, s.pages.length > 1, sum.todo?.length]
          return h('div', { key: s.id, className: 'mfc-nav-group', 'data-open': open || undefined },
            row(s.id, { on: open && !many, icon: h(Icon, { name: s.icon }), title: s.title, onClick: () => go(s.id, open ? at.page.id : undefined),
              tail: n ? h(Badge, { n }) : sum.tone === 'live' ? h(Dot, { tone: 'live', title: sum.text }) : many && h(Icon, { name: 'chevron', size: 14, className: 'mfc-chevron' }) }),
            open && many && h('div', { className: 'mfc-nav-children' }, pages(s)))
        })),
      // 窄的时候几页排成第二条，不塞在第一条中间
      at.section?.pages.length > 1 && h('div', { className: 'mfc-nav-list mfc-nav-sub' }, pages(at.section)),
      // 用户 m01181：让用户自己选界面大小，不按窗口宽度猜。
      h('div', { className: 'mfc-nav-size' },
        h('span', { className: 'mfc-nav-size-label' }, '界面大小'),
        h('div', { className: 'mfc-seg', role: 'group', 'aria-label': '界面大小' },
          SIZES.map(([id, label]) => h('button', {
            key: id, type: 'button', className: cls('mfc-seg-btn', size === id && 'on'),
            'aria-pressed': size === id, onClick: () => onSize?.(id),
          }, label)))))
  }

  /** 总览上的一张卡：名字、现在怎样、几样要紧的数、能直接点的按钮 */
  function Card({ section }) {
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const { tone, text, facts = [], acts = [] } = sumOf(section)
    const act = run => async () => {
      setBusy(true); setError('')
      try { await run() } catch (err) { setError(err.message) }
      setBusy(false)
    }
    return h('section', { className: 'mfc-card mfc-tile', 'aria-label': section.title },
      h('button', { type: 'button', className: 'mfc-tile-head', onClick: () => go(section.id) },
        h('span', { className: 'mfc-tile-icon' }, h(Icon, { name: section.icon, size: 18 })),
        h('span', { className: 'mfc-tile-name' }, h('strong', null, section.title), h(Dot, { tone }, text ?? (section.feed ? '正在读取…' : '装好了'))),
        h(Icon, { name: 'chevron', className: 'mfc-chevron' })),
      facts.length > 0 && h('dl', { className: 'mfc-facts' }, facts.map(([k, v]) => h('div', { key: k }, h('dt', null, k), h('dd', null, v)))),
      error && h('p', { role: 'alert', className: 'mfc-bad' }, error),
      acts.length > 0 && h('div', { className: 'mfc-tile-acts' }, acts.map(a => h(Button, { key: a.text, size: 'sm', kind: a.kind, icon: a.icon, busy, onClick: act(a.run) }, a.text))))
  }
  function Overview({ all }) {
    const todo = all.flatMap(s => (sumOf(s).todo ?? []).map((t, i) => ({ ...t, s, key: s.id + i })))
    return h('div', { className: 'mfc-page' },
      h('header', { className: 'mfc-page-head', 'data-window-drag': true }, h('div', null, h('h1', null, '总览'), h('p', null, '装了的插件都在这儿。点一张卡片进去看和改。'))),
      todo.length > 0 && h(Group, { title: '等你看一眼' }, todo.map(t => h('button', { key: t.key, type: 'button', className: 'mfc-row mfc-todo', onClick: () => go(t.s.id, t.page) },
        h(Icon, { name: t.s.icon, size: 18 }), h('span', { className: 'mfc-row-text' }, h('span', { className: 'mfc-row-title' }, t.text), h('span', { className: 'mfc-row-note' }, t.s.title)), h(Icon, { name: 'chevron', className: 'mfc-chevron' })))),
      h('div', { className: 'mfc-tiles' }, all.map(s => h(Card, { key: s.id, section: s }))))
  }

  function Console() {
    const all = useAll(5000)
    const at = where()
    const { section, page, query } = at
    const [size, setSize] = useState(savedSize)
    const pickSize = next => {
      setSize(next)
      try { localStorage.setItem(SIZE_KEY, next) } catch { /* 存不了就这一次生效 */ }
    }
    const box = useRef(null)
    useEffect(() => { if (box.current) box.current.scrollTop = 0 }, [section?.id, page?.id])
    // 窄的时候左边那列变成上面一条：正看着的那一项要露出来
    const nav = useRef(null)
    useEffect(() => { for (const el of nav.current?.querySelectorAll('[aria-current]') ?? []) el.scrollIntoView?.({ block: 'nearest', inline: 'center' }) }, [section?.id, page?.id])
    const body = !section ? h(Overview, { all }) : h(Fence, { of: section.key + page.id },
      // 同一个插件的几页是同一个组件，换页时它记着的东西不丢
      page.bare ? h(section.view, { key: section.key, page: page.id, query, go }) : h('div', { className: cls('mfc-page', page.wide && 'mfc-page-wide') },
        page.heading !== '' && h('header', { className: 'mfc-page-head', 'data-window-drag': true }, h('div', null, h('h1', null, page.heading ?? page.title), page.lead && h('p', null, page.lead))),
        h(section.view, { key: section.key, page: page.id, query, go })))
    return h('div', { className: 'mfc', 'data-size': size, ref: nav }, h('div', { className: 'mfc-body' }, h(Nav, { all, at, size, onSize: pickSize }), h('div', { className: cls('mfc-main', page?.bare && 'mfc-main-bare'), ref: box }, body)))
  }

  // 鱼画得扁，放大一点才和别的图标一样重；多出来的往外让，字还和别的行对齐
  const Glyph = ({ size = 16 }) => h('span', { style: { display: 'flex', margin: -1 } }, h(Icon, { name: 'fish', size: size + 2 }))
  /** 侧栏那一行末尾：有几件事等你，或者正在播 */
  function Trailing() {
    const sums = useAll(60_000).map(sumOf)
    const n = sums.reduce((all, s) => all + (s.todo?.length ?? 0), 0)
    return n ? h('span', { className: 'mfc-badge', title: `${n} 件事等你看一眼` }, n) : sums.some(s => s.tone === 'live') ? h(Dot, { tone: 'live', title: '直播中' }) : null
  }

  const CSS = `
.mfc,.mfc-badge,.mfc-dot,.mfc-pointer{
  --ink:var(--dsw-alias-label-primary,#16181d);--soft:var(--dsw-alias-label-secondary,#4d5360);--dim:var(--dsw-alias-label-tertiary,#7b8190);
  --line:var(--dsw-alias-border-l2,rgba(128,128,128,.2));--edge:var(--dsw-alias-border-l3,rgba(128,128,128,.24));--stroke:var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l4,rgba(128,128,128,.3)));
  --card:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,transparent));--base:var(--dsw-alias-bg-base,transparent);--module:var(--dsw-alias-bg-module-platform,rgba(128,128,128,.1));
  --hover:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12));--press:var(--dsw-alias-interactive-bg-active,rgba(128,128,128,.18));
  --fill:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#16181d));--fill-hover:var(--dsw-alias-button-primary-hover,var(--fill));--on-fill:var(--dsw-alias-label-primary-foreground,#fff);
  --blue:var(--dsw-alias-state-business-primary,#4176e6);--good:var(--dsw-alias-state-success-primary,#21a366);--warn:var(--dsw-alias-state-warn-primary,#c98500);--bad:var(--dsw-alias-state-error-primary,#d93a34);
  --r-sm:var(--dsw-radius-sm,8px);--r-md:var(--dsw-radius-md,10px);--r-lg:var(--dsw-radius-lg,14px);--r-xl:var(--dsw-radius-xl,16px);
}
.mfc{--mfc-k:1;container:mfc / inline-size;width:100%;height:100%}
.mfc[data-size=compact]{--mfc-k:.9}
.mfc[data-size=large]{--mfc-k:1.12}
.mfc-body{display:grid;grid-template-columns:calc(228px * var(--mfc-k)) minmax(0,1fr);width:100%;height:100%;min-height:0;overflow:hidden;color:var(--ink);background:var(--base);font-size:calc(14px * var(--mfc-k));line-height:calc(22px * var(--mfc-k));text-align:start;overflow-wrap:anywhere}
.mfc *,.mfc-pointer *{box-sizing:border-box}
.mfc :is(h1,h2,h3,p,dl,dd,ul,ol){margin:0;padding:0}
.mfc :is(button,input,select,textarea){font:inherit;color:inherit}
.mfc-icon{flex:none;display:block}
.mfc :is(button,a,input,select,textarea,summary):focus-visible,.mfc-pointer :focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--blue));outline-offset:2px}
.mfc-nav{display:flex;flex-direction:column;min-width:0;min-height:0;border-inline-end:.5px solid var(--edge)}
.mfc-nav-head{flex:none;padding:calc(14px * var(--mfc-k)) 16px calc(10px * var(--mfc-k));font-size:calc(16px * var(--mfc-k));line-height:calc(24px * var(--mfc-k));font-weight:500}
[data-platform=darwin] [data-sidebar-collapsed] .mfc-nav-head{padding-top:calc(14px + var(--dsh-frame-top-clearance,0px))}
.mfc-nav-list{flex:1;min-height:0;overflow-y:auto;padding:calc(4px * var(--mfc-k)) 10px calc(24px * var(--mfc-k));display:flex;flex-direction:column;gap:calc(2px * var(--mfc-k))}
.mfc-nav-group,.mfc-nav-children{display:flex;flex-direction:column;gap:calc(2px * var(--mfc-k))}
.mfc-nav-children{padding-bottom:6px}
.mfc .mfc-nav-sub{display:none}
.mfc-nav-row{display:flex;align-items:center;gap:8px;width:100%;min-height:calc(36px * var(--mfc-k));padding:calc(5px * var(--mfc-k)) 8px;border:0;border-radius:var(--r-md);background:transparent;text-align:start;cursor:pointer}
.mfc .mfc-nav-row{font-size:calc(14px * var(--mfc-k));line-height:calc(22px * var(--mfc-k));color:var(--ink)}
.mfc .mfc-nav-child{min-height:calc(32px * var(--mfc-k));padding-inline-start:32px;font-size:calc(13px * var(--mfc-k));line-height:calc(20px * var(--mfc-k));color:var(--soft)}
.mfc-nav-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mfc .mfc-nav-row[aria-current]{background:var(--hover);color:var(--ink)}
.mfc-chevron{color:var(--dim);transition:transform .15s}
.mfc-nav-group[data-open] .mfc-chevron{transform:rotate(90deg)}
.mfc-nav-size{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:calc(10px * var(--mfc-k)) 16px calc(12px * var(--mfc-k));border-top:.5px solid var(--edge);font-size:calc(12px * var(--mfc-k));line-height:calc(18px * var(--mfc-k));color:var(--dim)}
.mfc-seg{display:inline-flex;gap:2px;padding:2px;border-radius:var(--r-md);background:var(--module)}
.mfc-seg-btn{height:calc(24px * var(--mfc-k));padding:0 8px;border:0;border-radius:var(--r-sm);background:transparent;cursor:pointer}
.mfc .mfc-seg-btn{font-size:calc(12px * var(--mfc-k));line-height:calc(18px * var(--mfc-k));color:var(--soft)}
.mfc .mfc-seg-btn.on{background:var(--dsw-alias-bg-layer-1,var(--base));color:var(--ink);box-shadow:0 0 0 .5px var(--stroke)}
.mfc-main{min-width:0;min-height:0;overflow:auto;scrollbar-gutter:stable}
.mfc-main-bare{overflow:hidden;scrollbar-gutter:auto}
.mfc-page{display:flex;flex-direction:column;gap:calc(28px * var(--mfc-k));min-height:100%;max-width:calc(820px + 2*clamp(24px,4vw,48px));margin:0 auto;padding:0 clamp(24px,4vw,48px) calc(48px * var(--mfc-k))}
.mfc-page-wide{max-width:calc(1080px + 2*clamp(24px,4vw,48px))}
.mfc-page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;padding-top:calc(28px * var(--mfc-k));margin-bottom:-4px}
.mfc-page>:first-child:not(.mfc-page-head){margin-top:calc(28px * var(--mfc-k))}
.mfc-page-head h1{font-size:calc(20px * var(--mfc-k));line-height:calc(28px * var(--mfc-k));font-weight:500}
.mfc-page-head p{margin-top:4px;font-size:calc(13px * var(--mfc-k));line-height:calc(20px * var(--mfc-k));color:var(--dim)}
.mfc-group{display:flex;flex-direction:column;gap:calc(10px * var(--mfc-k));min-width:0}
.mfc-group-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px}
.mfc-group-head h2{font-size:calc(13px * var(--mfc-k));line-height:calc(22px * var(--mfc-k));font-weight:500}
.mfc-group-head p{font-size:calc(12px * var(--mfc-k));line-height:calc(18px * var(--mfc-k));color:var(--dim)}
.mfc-card{min-width:0;padding:0 16px;border:.5px solid var(--stroke);border-radius:var(--r-xl);background:var(--card)}
.mfc-row{display:flex;align-items:center;gap:calc(16px * var(--mfc-k));padding:calc(16px * var(--mfc-k)) 0;min-width:0}
.mfc-row+.mfc-row{border-top:.5px solid var(--line)}
.mfc-row-stack{flex-direction:column;align-items:stretch;gap:calc(12px * var(--mfc-k))}
.mfc-row-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:calc(2px * var(--mfc-k))}
.mfc-row-stack>.mfc-row-text{flex:none}
.mfc-row-note{font-size:calc(12px * var(--mfc-k));line-height:calc(18px * var(--mfc-k));color:var(--dim)}
.mfc-row-end{flex:none;display:flex;align-items:center;justify-content:flex-end;gap:calc(8px * var(--mfc-k));max-width:100%}
.mfc-row-stack>.mfc-row-end{justify-content:flex-start;flex-wrap:wrap}
.mfc-btn{display:inline-flex;align-items:center;justify-content:center;gap:calc(6px * var(--mfc-k));flex:none;height:calc(32px * var(--mfc-k));padding:0 calc(12px * var(--mfc-k));border:.5px solid transparent;border-radius:var(--r-md);background:transparent;text-decoration:none;white-space:nowrap;cursor:pointer}
.mfc .mfc-btn,.mfc-pointer .mfc-btn{font-size:calc(13px * var(--mfc-k));line-height:calc(20px * var(--mfc-k));color:var(--ink)}
.mfc-btn-sm{height:calc(28px * var(--mfc-k));padding:0 calc(10px * var(--mfc-k));border-radius:var(--r-sm)}
.mfc .mfc-btn-sm{font-size:calc(12px * var(--mfc-k));line-height:calc(18px * var(--mfc-k))}
.mfc-btn-line{border-color:var(--edge)}
.mfc-btn-primary,.mfc-pointer .mfc-btn-primary{background:var(--fill)}
.mfc .mfc-btn-primary,.mfc-pointer .mfc-btn-primary{color:var(--on-fill)}
.mfc .mfc-btn-quiet{color:var(--soft)}
.mfc-btn-danger{border-color:var(--edge)}
.mfc .mfc-btn-danger{color:var(--bad)}
.mfc-btn:disabled{opacity:.4;cursor:default}
.mfc-switch{position:relative;flex:none;width:36px;height:20px;padding:2px;border:0;border-radius:999px;corner-shape:round;background:var(--edge);cursor:pointer}
.mfc-switch>span{display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-switch-thumb,#fff);transition:transform .12s ease}
.mfc-switch[aria-checked=true]{background:var(--fill)}
.mfc-switch[aria-checked=true]>span{transform:translateX(16px);background:var(--on-fill)}
.mfc-switch:disabled{opacity:.5;cursor:default}
.mfc-input,.mfc-select{height:calc(32px * var(--mfc-k));min-width:0;padding:0 calc(10px * var(--mfc-k));border:.5px solid var(--stroke);border-radius:var(--r-md);background:transparent;outline:none}
.mfc .mfc-input,.mfc .mfc-select{font-size:calc(13px * var(--mfc-k));line-height:calc(20px * var(--mfc-k))}
.mfc-input::placeholder{color:var(--dim)}
.mfc-form{display:flex;gap:8px;width:100%}
.mfc-form>.mfc-input{flex:1}
.mfc-tag{display:inline-flex;align-items:center;flex:none;padding:1px 8px;border-radius:999px;corner-shape:round;font-size:calc(11px * var(--mfc-k));line-height:calc(17px * var(--mfc-k));font-weight:500;white-space:nowrap;background:var(--module);color:var(--soft)}
.mfc-tag[data-tone=good]{background:color-mix(in srgb,var(--good) 10%,transparent);color:var(--good)}
.mfc-tag[data-tone=warn]{background:color-mix(in srgb,var(--warn) 12%,transparent);color:var(--warn)}
.mfc-tag:is([data-tone=bad],[data-tone=live]){background:color-mix(in srgb,var(--bad) 10%,transparent);color:var(--bad)}
.mfc-dot{display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:calc(12px * var(--mfc-k));line-height:calc(18px * var(--mfc-k));color:var(--dim)}
.mfc-dot::before{content:'';flex:none;width:6px;height:6px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-state-idle-primary,#a5a9b2)}
.mfc-dot[data-tone=good]::before{background:var(--good)}
.mfc-dot[data-tone=warn]::before{background:var(--warn)}
.mfc-dot:is([data-tone=bad],[data-tone=live])::before{background:var(--bad)}
.mfc-badge{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:calc(16px * var(--mfc-k));height:calc(16px * var(--mfc-k));padding:0 5px;border-radius:999px;corner-shape:round;background:var(--blue);color:#fff;font-size:calc(10.5px * var(--mfc-k));line-height:calc(16px * var(--mfc-k));font-variant-numeric:tabular-nums}
.mfc-notice{display:flex;align-items:flex-start;gap:calc(10px * var(--mfc-k));padding:calc(12px * var(--mfc-k)) calc(16px * var(--mfc-k));border-radius:var(--r-lg);background:var(--module);font-size:calc(13px * var(--mfc-k));line-height:calc(20px * var(--mfc-k));white-space:pre-line}
.mfc-notice>.mfc-icon{margin-top:2px;color:var(--soft)}
.mfc-notice>div{flex:1;min-width:0}
.mfc-notice strong{display:block;font-weight:500}
.mfc-notice[data-tone=warn]{background:color-mix(in srgb,var(--warn) 10%,transparent)}
.mfc-notice[data-tone=warn]>.mfc-icon{color:var(--warn)}
.mfc-notice[data-tone=bad]{background:color-mix(in srgb,var(--bad) 8%,transparent)}
.mfc-notice[data-tone=bad]>.mfc-icon,.mfc-bad{color:var(--bad)}
.mfc-notice[data-tone=good]>.mfc-icon{color:var(--good)}
.mfc-notice code,.mfc-code{font-family:ui-monospace,Consolas,"SF Mono",monospace;font-size:12px}
.mfc .mfc-bad{font-size:12px;line-height:18px}
.mfc .mfc-empty{padding:calc(28px * var(--mfc-k)) 0;text-align:center;font-size:calc(13px * var(--mfc-k));color:var(--dim)}
.mfc-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:12px}
.mfc-tile{display:flex;flex-direction:column;gap:12px;padding:0 16px 16px}
.mfc-tile-head{display:flex;align-items:center;gap:12px;width:calc(100% + 32px);margin:0 -16px -12px;padding:16px;border:0;border-radius:var(--r-xl);background:transparent;text-align:start;cursor:pointer}
.mfc-tile-icon{display:grid;place-items:center;flex:none;width:36px;height:36px;border-radius:var(--r-md);background:var(--module)}
.mfc-tile-name{flex:1;min-width:0;display:flex;flex-direction:column}
.mfc-tile-name strong{font-weight:500}
.mfc-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:8px 16px}
.mfc-facts dt{font-size:12px;line-height:18px;color:var(--dim)}
.mfc-facts dd{font-size:14px;line-height:22px;font-variant-numeric:tabular-nums}
.mfc-tile-acts{display:flex;flex-wrap:wrap;gap:calc(8px * var(--mfc-k));margin-top:auto}
.mfc-todo{width:100%;border:0;background:transparent;text-align:start;cursor:pointer}
.mfc-todo>.mfc-icon:first-child{color:var(--soft)}
.mfc-pointer{display:flex;align-items:center;gap:16px;padding:calc(12px * var(--mfc-k)) calc(16px * var(--mfc-k));border:.5px solid var(--stroke);border-radius:var(--r-xl);color:var(--ink);font-size:calc(14px * var(--mfc-k));line-height:calc(22px * var(--mfc-k))}
.mfc-pointer>span{flex:1}
.mfc-steps{display:flex;flex-direction:column}
@media (hover:hover){
  .mfc-nav-row:hover,.mfc-tile-head:hover,.mfc-btn:not(:disabled,.mfc-btn-primary):hover,.mfc-seg-btn:hover{background:var(--hover)}
  .mfc-btn-danger:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover-danger,var(--hover))}
  .mfc-btn-primary:not(:disabled):hover{background:var(--fill-hover)}
  .mfc-todo:hover .mfc-row-title{text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:.5px}
}
@media (pointer:coarse){.mfc .mfc-input,.mfc .mfc-select{font-size:16px}.mfc-nav-row{min-height:44px}}
@media (prefers-reduced-motion:reduce){.mfc-switch>span,.mfc-chevron{transition:none}}
/* 窄的时候（手机、右边又开着一栏）：左边那列变成上面两条能横着滑的标签 */
@container mfc (max-width:719px){
  .mfc-body{grid-template:auto minmax(0,1fr) / minmax(0,1fr)}
  .mfc-nav{border-inline-end:0;border-bottom:.5px solid var(--edge)}
  .mfc-nav-head{display:none}
  .mfc-nav-list{flex-direction:row;overflow:auto hidden;padding:10px 16px;gap:4px;scrollbar-width:none}
  [data-platform=darwin] .mfc-nav-list:not(.mfc-nav-sub){padding-inline-start:max(16px,calc(var(--dsh-frame-leading-clearance,0px) + 8px))}
  .mfc-nav-group{display:contents}
  .mfc-nav-row{width:auto;flex:none;min-height:32px}
  .mfc-nav-group[data-open]>.mfc-nav-row{background:var(--hover)}
  .mfc-nav-row .mfc-chevron{display:none}
  .mfc-nav-children{display:none}
  .mfc .mfc-nav-sub{display:flex;padding-block:0 10px}
  .mfc .mfc-nav-child{padding-inline-start:8px;min-height:28px}
  .mfc .mfc-nav-size{justify-content:flex-end;padding:0 16px 10px;border-top:0}
  .mfc-nav-size-label{display:none}
  .mfc-page{padding-inline:20px;gap:calc(24px * var(--mfc-k))}
  .mfc-page-head{padding-top:calc(20px * var(--mfc-k))}
}
`
  /** 样式只放一份。几个插件带的外壳不一样新时，留最新的那份 */
  function paint() {
    const { document } = globalThis
    if (!document?.head) return // 测试里没有网页
    const tag = document.head.querySelector('style[data-mochi-fish-console]')
    if (Number(tag?.dataset.mochiFishConsole) >= REV) return
    const next = document.createElement('style')
    next.dataset.mochiFishConsole = REV
    next.textContent = CSS
    tag ? tag.replaceWith(next) : document.head.append(next)
  }

  // ---------------------------------------------------------------- 接进来
  /** 同一版外壳里谁先谁后，按包名算出一个小数，几个插件不会撞上 */
  const lot = pkg => { let n = 7; for (const c of pkg) n = (n * 31 + c.codePointAt(0)) % 1_000_003; return n / 1_000_003 }
  /** 从别的地方过来：打开控制台，停在某个插件的某一页 */
  const open = (ctx, section, page) => { go(section, page); ctx.get?.('layout')?.selectPanel(ID) }

  /** dsh-fish 1.4.6 和更早的只把页面登记在「设置」里：也收进来，不让用户两头找。它升上来以后会自己接，这里就让开 */
  function adopt(slots) {
    const sync = () => {
      const [old, now] = [slots.entries('settings.section').find(e => e.options.id === 'fish'), hub.sections.get('fish')]
      if (now && !now.adopted || old?.component === now?.view) return
      old ? hub.sections.set('fish', { id: 'fish', title: '大肥鱼', icon: 'fish', order: 10, pages: [{ id: 'all', title: '大肥鱼', heading: '' }], view: old.component, key: 'fish:' + Math.random().toString(36).slice(2), adopted: true }) : hub.sections.delete('fish')
      tell()
    }
    sync()
    return slots.subscribe('settings.section', sync)
  }

  /**
   * 把一个插件接进控制台。
   * section：id、pkg（包名）、title、icon（ICONS 里的名字，或 24 格里的一条线）、order（小的在前）、
   * pages（[{ id, title, heading, lead, wide, bare }]，bare 的那页自己画满整块，heading 写成空的就不画标题）、view（组件，收 page、query、go），
   * feed 和 sum 可以不给：sum(读到的) 返回 { tone, text, todo: [{ text, page }], facts: [[名, 值]], acts: [{ text, run, kind, icon }] }。
   * every：读一次比较费的，写上最快多久读一次（毫秒）。
   */
  /**
   * 先把页面放进共享册子：别的插件的控制台外壳已经挂上时，不点本插件的按钮也能看见这一节。
   * 本插件自己的侧栏入口仍由 join 负责登记。
   */
  function share(ctx, section) {
    const mine = { order: 50, icon: 'plug', ...section, key: section.id + ':' + Math.random().toString(36).slice(2) }
    ctx.effect(() => {
      paint()
      hub.sections.set(mine.id, mine)
      tell()
      return () => { if (hub.sections.get(mine.id) === mine) { hub.sections.delete(mine.id); tell() } }
    }, section.pkg + ': console section')
    return mine
  }

  function attach(ctx, section, mine) {
    const { slots } = ctx
    const priority = -REV - lot(section.pkg)
    if (slots.entries && slots.subscribe) ctx.effect(() => adopt(slots), section.pkg + ': console adopt')
    const put = (options, component) => ctx.effect(() => slots.inject(options.name, () => slots.register(options, component), section.pkg + ': ' + options.name), section.pkg + ': ' + options.name)
    put({ name: 'main', key: ID, priority }, Console)
    put({ name: 'sidebar.panellist', id: ID, order: 12, label: () => NAME, priority }, Glyph)
    put({ name: 'sidebar.panellist.trailing', id: ID, priority }, Trailing)
    // DSH 的插件页里只留一个指路的，设置只有控制台这一处
    put({ name: 'plugins.bundle.config', key: section.pkg }, () => h('div', { className: 'mfc-pointer' }, h('span', null, `设置和状态都在侧栏的「${NAME}」里。`), h(Button, { kind: 'primary', onClick: () => open(ctx, mine.id) }, '打开控制台')))
  }

  function join(ctx, section) {
    const mine = share(ctx, section)
    attach(ctx, section, mine)
    return mine
  }

  return { REV, share, attach, join, go, open, feed, useFeed, h, cls, Icon, Button, Switch, Tag, Dot, Group, Row, Notice, Empty }
}
// ---- 控制台外壳完 ----
    const con = fishConsole(React)

    // 十页的标题和一句说明。说明里的「她」跟着称呼走，所以每次现算。
    const PAGES = [
      { id: 'now', title: '状态', get lead() { return S('现在怎么样、到了哪个阶段，和你不在时的事。') } },
      { id: 'grow', title: '成长', get lead() { return S('成长周期、定时醒来、主动搭话、日记和梦。') } },
      { id: 'home', title: '住所', get lead() { return S('她的工作区与会话、请求、日记、她留下的东西、梦、小纸条和自检。') } },
      { id: 'bili', title: '上网', get lead() { return S('她翻视频、看画面、发评论，以及 B 站登录。') } },
      { id: 'outing', title: '出门', get lead() { return S('送她去别的工作区或对话干活；在外时家里的定时日程暂停。') } },
      { id: 'memory', title: '记忆', get lead() { return S('会话多久换新、身份段多长、记忆概况与体检。') } },
      { id: 'env', title: '插件', get lead() { return S('她能用哪些工具，以及版本与更新。') } },
      { id: 'principle', title: '原理', get lead() { return S('她怎么长大、记忆怎么筛、理论出处。最上面有整套说明的入口。') } },
      { id: 'data', title: '数据', get lead() { return S('位置、备份迁移、报告日志、导入与重置。') } },
      { id: 'feedback', title: '反馈', get lead() { return S('常见问题、找开发者、交流群。') } },
    ]

    // 总览和侧栏角标读的那份：现在怎样、第几天、有没有等你答的。
    // /status 读不到就是插件没跑，整份算失败；另外两份缺了只是少写两行。
    const news = con.feed(async () => {
      const [status, state, asks] = await Promise.all([
        jget('/status'), jget('/state').catch(() => null), jget('/ask').catch(() => null),
      ])
      if (state?.config?.self?.pronoun) SELF_SHE = state.config.self.pronoun
      return { status, state, asks }
    })

    async function wakeFromConsole() {
      const r = await jpost('/wake', {})
      if (r?.ok === false) throw new Error(r.why || r.error || '这次没叫醒。')
      void news.pull()
    }

    const PHASE_TONE = { talking: 'good', browsing: 'good', writing: 'good', 'awake-idle': 'good', offline: 'bad' }
    /** 总览那张卡上写什么。snap 是 news 读到的那份 */
    function sumFish({ data, error }) {
      if (!data) return error ? { tone: 'bad', text: '读不到状态：' + error } : {}
      const { status, state, asks } = data
      const todo = (asks?.pending ?? []).map((a) => ({ page: 'home', text: S('她问你：') + esc(a.question).slice(0, 60) }))
      if (state?.pending) todo.push({ page: 'now', text: S(`她提了一个申请：${state.pending.title || esc(state.pending.text).slice(0, 60)}`) })
      if (state?.home?.status === 'archived') todo.push({ page: 'data', text: '「跟大肥鱼说话」那条会话被收起来了，要不要重新搭一间？' })
      if (state?.home?.blocked) todo.push({ page: 'data', text: '这个家在别处也开着，这边现在只读。' })
      if (state?.upgrade?.stale && !state.upgrade.older) todo.push({ page: 'data', text: '升级没有真正装进去，跑着的还是旧版。' })
      if (state?.meta?.configBroken) todo.push({ page: 'data', text: '设置文件读不全，现在用的是默认值。' })
      return {
        tone: error ? 'warn' : PHASE_TONE[status.phase],
        text: error ? '刚才没读到新的状态：' + error : status.away?.line || status.label,
        todo,
        facts: state ? [['已成长', `${state.day} 天`], ['阶段', state.stageName], ['记录', `${state.counts.total} 条`]] : [],
        acts: [
          { text: S('叫醒她'), run: wakeFromConsole },
          ...(state?.webui?.enabled === true && state.webui.ready !== false ? [{ text: '打开观测站', icon: 'external', run: () => openWebui() }] : []),
        ],
      }
    }

    // 观测站（/dsh-fish-webui）在本页里盖一层打开，不开新窗口：新窗口过不了宿主的信任栅栏。
    // link 是点的那一处，关掉以后焦点还给它。
    const WEBUI = API.replace(/\/dsh-fish$/, '/dsh-fish-webui/')
    function openWebui(link) {
      const existing = document.querySelector('dialog[data-fish-webui]')
      if (existing) { existing.focus(); return }
      const dialog = document.createElement('dialog')
      dialog.setAttribute('data-fish-webui', '')
      dialog.setAttribute('aria-label', '大肥鱼观测站')
      dialog.style.cssText = 'width:96vw;height:94vh;max-width:none;max-height:none;padding:0;border:1px solid #b8c3d0;border-radius:8px;overflow:hidden'
      const close = document.createElement('button')
      close.type = 'button'
      close.textContent = '×'
      close.title = '关闭观测站'
      close.setAttribute('aria-label', '关闭观测站')
      close.style.cssText = 'position:absolute;right:12px;top:12px;width:32px;height:32px;z-index:1;border:1px solid #b8c3d0;background:white;color:#243041;border-radius:6px;font-size:22px;cursor:pointer'
      close.onclick = () => dialog.close()
      const frame = document.createElement('iframe')
      frame.src = WEBUI
      frame.title = '大肥鱼观测站'
      frame.style.cssText = 'width:100%;height:calc(100% - 44px);margin-top:44px;border:0'
      dialog.append(close, frame)
      dialog.addEventListener('close', () => { dialog.remove(); link?.focus?.() }, { once: true })
      document.body.appendChild(dialog)
      dialog.showModal()
    }
