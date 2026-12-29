/**
 * 假宿主：只够把真插件（lib/index.js 的 apply）整个跑起来，再按 DSH 的先后走一轮对话。
 *
 * 模型不在里面，也不加延迟：量的是插件自己花的时间。先后照宿主 agent-loop：
 *   turn/start → 组装提示词 → pre-step（放行来信）→ 再读一次动态段 →〔模型〕
 *   → 来信落盘 → 她的回复落盘 → step/end → turn/end → 插件结账
 */
import http from 'node:http'
import { performance } from 'node:perf_hooks'

/** cordis 事件的最小版：emit 收集返回的 Promise，waterfall 逐层传 next。 */
function bus() {
  const map = new Map()
  return {
    on(name, fn, opts) {
      const list = map.get(name) ?? []
      if (opts?.prepend) list.unshift(fn)
      else list.push(fn)
      map.set(name, list)
      return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1) }
    },
    emit: (name, ...args) => Promise.all([...(map.get(name) ?? [])].map((fn) => fn(...args))),
    waterfall(name, args, last) {
      const list = [...(map.get(name) ?? [])]
      const run = (i) => (i < list.length ? list[i](...args, () => run(i + 1)) : last())
      return Promise.resolve(run(0))
    },
  }
}

/** 宿主自己那几段：大小按默认组合的量级给，好让重排和去重有东西可动。 */
const HOST_SECTIONS = [
  { name: 'harness:identity', order: 0, text: 'You run inside a local agent harness.' },
  { name: 'deployment:persona-prefix', order: 100, text: 'You are a coding agent. '.repeat(40) },
  { name: 'tools:guidance', order: 2000, text: 'Prefer dedicated tools over shell commands. '.repeat(60) },
]

/** 桥那条路上她回的话：假模型没有延迟，永远回这一句。 */
const REPLY = '听见了。我先把手边这点弄完，晚一点再接着说。'

export function makeHost() {
  const top = bus()
  const tools = new Map()
  const routes = []
  const workspaces = new Map()
  const agents = new Map()
  let bootDone
  const booted = new Promise((ok, no) => {
    // 起不来就报错退出，别让整个跑分（和 CI）一直等下去。
    const late = setTimeout(() => no(new Error('等了两分钟，插件还没起来')), 120_000)
    bootDone = () => { clearTimeout(late); ok(null) }
  })

  function makeAgent(id, cwd) {
    const own = bus()
    const sections = []
    const contexts = []
    const put = (list) => (spec) => { list.push(spec); return () => { const i = list.indexOf(spec); if (i >= 0) list.splice(i, 1) } }
    const log = []
    return {
      id, own, sections, contexts, log, turn: 0,
      session: { id, header: { id, cwd }, eventAt: (i) => log[i] },
      ctx: {
        on: own.on,
        effect() {},
        systemPrompt: { section: put(sections), context: put(contexts) },
        tools: {
          view: () => ({ restrictableNames: new Set(tools.keys()), visible: new Map([...tools.keys()].map((n) => [n, {}])) }),
          restrict: () => () => {},
          guard: () => () => {},
        },
      },
      followup() {},
      queue: Promise.resolve(),
    }
  }

  const registry = {
    archivedSessionIds: [],
    list: () => [...workspaces.values()],
    get: (id) => workspaces.get(id) ?? null,
    async create(path, title) {
      const w = { id: `ws-${workspaces.size + 1}`, path, title, sessionIds: [] }
      workspaces.set(w.id, w)
      return w
    },
  }
  /** 重启后的宿主还记得上回的工作区和会话：照她的 home.json 摆回去，不然插件会以为家没了。 */
  function reopen({ wsId, sessionId }, cwd) {
    workspaces.set(wsId, { id: wsId, path: cwd, title: '', sessionIds: [sessionId] })
    agents.set(sessionId, makeAgent(sessionId, cwd))
  }

  const quiet = () => {}
  const ctx = {
    on: top.on,
    effect() {},
    logger: {
      info: quiet, warn: quiet, error: quiet,
      // boot() 的最后一行；到这里她才算真的能用。
      debug: (...a) => { if (String(a[0]).includes('启动 · 第')) bootDone() },
    },
    tools: { register: (spec) => { tools.set(spec.name, spec); return () => tools.delete(spec.name) } },
    webServer: { register: (r) => { routes.push(r); return () => { const i = routes.indexOf(r); if (i >= 0) routes.splice(i, 1) } } },
    connection: { requestRejection: () => null },
    workspaceRegistry: registry,
    agents: { list: () => [...agents.values()], get: (id) => agents.get(id) },
    sessionController: {
      async create({ workspaceId, cwd } = /** @type {any} */ ({})) {
        const ws = workspaces.get(workspaceId)
        const id = `bench-session-${agents.size + 1}`
        ws?.sessionIds.unshift(id)
        const agent = makeAgent(id, cwd ?? ws?.path ?? '')
        agents.set(id, agent)
        void top.emit('agent/created', { agent })
        return { sessionId: id }
      },
      async resolveAgent(id) { return { agent: agents.get(id) } },
      async list() { return { items: [...agents.keys()].map((sessionId) => ({ sessionId, blank: false })) } },
      async rename() {},
      // 桥（/say）投来的话：宿主排进那间房的队里跑一轮就返回，不等她说完。
      async prompt({ requestId, sessionId, content }) {
        const agent = agents.get(sessionId)
        agent.queue = agent.queue.catch(() => {}).then(() => turn(content[0].text, REPLY, { agent, rpcId: requestId }))
        return { ok: true }
      },
    },
    bail() {},
    get(key) { return key in ctx ? ctx[key] : undefined },
  }

  /** 从 agent 现在挂着的段里组装一份提示词，和宿主一样每一步都重算。 */
  async function assemble(agent) {
    const read = (s) => ({ name: s.name, order: s.order, text: typeof s.text === 'function' ? s.text() : s.text })
    const base = { sections: [...HOST_SECTIONS, ...agent.sections].sort((a, b) => a.order - b.order).map(read) }
    const out = await agent.own.waterfall('system-prompt/assemble', [base, {}], async () => base)
    return { system: out.sections.map((s) => s.text).filter(Boolean).join('\n\n'), context: agent.contexts.map(read) }
  }

  /**
   * 走一轮。返回 before（开口前插件花的毫秒）、settle（记下来信、回复和结账的毫秒）和这一轮的系统提示词。
   * @param {string} me @param {string} her
   * @param {{ agent?: any, rpcId?: string }} [o]
   */
  async function turn(me, her, { agent = [...agents.values()][0], rpcId } = {}) {
    const n = ++agent.turn
    const send = (type, data) => {
      const event = { type, seq: agent.log.length, time: Date.now(), data }
      agent.log.push(event)
      return top.emit('session/event', agent.session, event)
    }
    const message = {
      id: `bench-m-${n}`, role: 'user', content: [{ type: 'text', text: me }],
      // 客户端里亲手打的字带时区，桥走 prompt() 投来的不带：插件靠这个分辨是谁来的。
      source: rpcId ? { kind: 'user', rpcId } : { kind: 'user', rpcId: `bench-${n}`, clientTimeZone: 'Asia/Shanghai' },
    }
    const t0 = performance.now()
    void send('turn/start', { turn: n })
    const prompt = await assemble(agent)
    await top.waterfall('agent/pre-step', [{ agent, turn: n, step: 1, messages: [message] }], async () => ({ kind: 'enter', messages: [message] }))
    const sections = agent.contexts.map((s) => ({ name: s.name, text: s.text() }))
    const before = performance.now() - t0

    const t1 = performance.now()
    const pending = [send('user/message', message)]
    pending.push(send('user/message', { id: `bench-c-${n}`, role: 'user', content: [], source: { kind: 'runtime-context', sections } }))
    pending.push(send('assistant/message', { message: { id: `bench-a-${n}`, content: [{ type: 'text', text: her }] }, usage: { outputTokens: 80 } }))
    void send('step/end', { turn: n })
    await Promise.all(pending)
    await send('turn/end', { turn: n })
    return { before, settle: performance.now() - t1, system: prompt.system }
  }

  /** 她调一个工具：走注册进来的那份定义，外面那层记账也在里面。 */
  let calls = 0
  function call(name, args, agent = [...agents.values()][0]) {
    const exec = { name, arguments: args, callId: `bench-call-${++calls}`, agent, session: agent.session, sessionId: agent.id }
    return tools.get(name).execute(args, exec)
  }

  /** 把插件注册的路由架到 127.0.0.1 的随机端口上，像浏览器那样真的走一趟 HTTP。 */
  async function serve() {
    const server = http.createServer((req, res) => {
      const path = String(req.url).split('?')[0]
      const hit = routes.filter((r) => (r.kind === 'exact' ? path === r.path : path === r.path || path.startsWith(r.path + '/')))
        .sort((a, b) => b.path.length - a.path.length)[0]
      if (hit) return hit.handler(req, res)
      res.writeHead(404)
      return res.end()
    })
    await new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(null)))
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address())
    /** @returns {Promise<{ bytes: number, body: string }>} */
    const ask = (method, path, data) => new Promise((ok, no) => {
      const req = http.request({ host: '127.0.0.1', port, path, method, headers: { 'x-fish-webui': '1', 'content-type': 'application/json' } }, (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const b = Buffer.concat(chunks)
          // 出错的页面往往又小又快，不拦住就会被当成「变快了」。
          if (res.statusCode !== 200) no(new Error(`${method} ${path} 回了 ${res.statusCode}：${b.toString('utf8').slice(0, 200)}`))
          else ok({ bytes: b.length, body: b.toString('utf8') })
        })
      })
      req.on('error', no)
      req.end(data ? JSON.stringify(data) : undefined)
    })
    return {
      get: (path) => ask('GET', path),
      post: (path, data) => ask('POST', path, data),
      close: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => ok(null)) }),
    }
  }

  /** 桥投来的那些轮都结完账了。 */
  const idle = () => Promise.all([...agents.values()].map((a) => a.queue))

  return { booted, ctx, reopen, turn, call, serve, idle }
}
