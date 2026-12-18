    function MemoryProviderControl({ backend }) {
      const [provider, setProvider] = useState(null)
      const [busy, setBusy] = useState(false)
      const [ask, setAsk] = useState(null)
      const [error, setError] = useState('')
const refresh = () => jget('/memory-provider').then(v => { setProvider(v); setError('') }).catch(err => setError(err.message))
      useEffect(() => { void refresh() }, [backend])
      const askFor = backend => {
        const row = provider?.providers?.find(item => item.id === backend)
        setAsk({ backend, label: row?.label || backend, tools: [...(row?.tools || [])] })
      }
      const change = async ({ backend, tools }) => {
        setBusy(true)
        try { setProvider(await jpost('/memory-provider', { backend, confirmed: true, approvedTools: tools })); setAsk(null); setError('') }
        catch (err) { setError(err.message); void refresh() }
        finally { setBusy(false) }
      }
      // 2026-12-10（PR #223 评审 4）：目标插件卸载后重试永远失败，得给一个受支持的出口。
      const abandon = async () => {
        if (!window.confirm(S('放弃这次没做完的迁移，回到 fish 自带记忆？会先按校验过的备份恢复日常记忆，再解冻。'))) return
        setBusy(true)
        try { setProvider(await jpost('/memory-provider', { action: 'abandon' })); setAsk(null); setError('') }
        catch (err) { setError(err.message); void refresh() }
        finally { setBusy(false) }
      }
      // 2026-12-10（PR #225 评审）：插件只能申请；确认/拒绝/解除暂停都由主人点。
      const act = async (action, requestId) => {
        const askText = action === 'confirm' ? S('确认这条插件请求？会按事务迁移日常记忆，并只放行列出的工具。')
          : action === 'deny' ? S('拒绝这条插件请求？') : S('只解除暂停、不恢复数据？')
        if (!window.confirm(askText)) return
        setBusy(true)
        try { setProvider(await jpost('/memory-provider', { action, requestId })); setError('') }
        catch (err) { setError(err.message); void refresh() }
        finally { setBusy(false) }
      }
      const providers = provider?.providers || []
      const target = ask?.backend === 'native' ? S('fish 自带记忆') : ask?.label
      const label = providers.find(row => row.id === provider?.backend)?.label || provider?.backend
      // 状态只用一个点 + 一句说明，不再摊成「日常记忆 / 记忆后端 / …」五行
      // （2026-12-12，用户 m11739）。
      const external = provider ? provider.backend !== 'native' : false
      const tone = !provider ? '' : provider.paused ? 'warn' : external ? (provider.connected ? 'on' : 'off') : 'on'
      const note = !provider ? S('正在读取记忆后端…')
        : provider.paused ? S('记忆迁移没做完；先重试或放弃迁移，再切换后端。')
        : external
          ? provider.connected
            ? `${S('日常记忆已经连到')} ${label}${S('；保存、整理和召回都走它。')}`
            : `${label} ${S('当前没连上；先刷新，或者切回自带记忆。')}`
          : providers.length
            ? S('自带记忆在本地；也可以连一个兼容的插件后端。')
            : S('自带记忆在本地；没检测到可连接的插件后端，这不影响使用。')
      return h('section', { className: 'card full mem-backend' },
        h('div', { className: 'mem-head' },
          h('div', { className: 'mem-title' },
            h('span', { className: `mem-dot ${tone}`, 'aria-hidden': 'true' }),
            h('h3', { className: 'mem-name' }, S('日常记忆')),
            h('span', { className: `mem-badge ${tone}` }, label && provider ? label : S('fish 自带记忆'))),
          h('button', {
            className: 'mem-refresh', type: 'button', disabled: busy, onClick: refresh,
            title: S('刷新连接状态'), 'aria-label': S('刷新连接状态'),
          }, '↻')),
        h('div', { className: 'mem-row' },
          h('label', { className: 'mem-pick' }, S('记忆后端'),
            h('select', { value: provider?.backend || 'native', disabled: busy || !provider,
              onChange: event => askFor(event.target.value) },
              h('option', { value: 'native' }, S('fish 自带记忆')),
              ...providers.map(row => h('option', { key: row.id, value: row.id, disabled: !row.compatible }, row.label)),
              provider && provider.backend !== 'native' && !providers.some(row => row.id === provider.backend)
                ? h('option', { value: provider.backend }, provider.backend) : null))),
        h('p', { className: 'hint', role: 'status' }, note),
        provider?.transfer?.phase === 'complete' ? h('p', { className: 'hint', style: { overflowWrap: 'anywhere' } }, `${S('已迁移')} ${provider.transfer.count} ${S('条记忆，备份保存在')} ${provider.transfer.backup}`) : null,
        provider?.lastError || error ? h('p', { className: 'err', role: 'alert' }, error || provider.lastError) : null,
        (provider?.paused && provider?.transfer) || (provider && provider.backend !== 'native')
          ? h('div', { className: 'mem-actions' },
            provider?.paused && provider?.transfer ? h('button', { type: 'button', disabled: busy, onClick: () => askFor(provider.transfer.to) }, S('重试迁移')) : null,
            provider?.paused && provider?.transfer ? h('button', { className: 'ghost', type: 'button', disabled: busy, onClick: abandon }, S('放弃迁移，回到自带记忆')) : null,
            provider?.paused ? h('button', { className: 'ghost', type: 'button', disabled: busy, onClick: () => act('resume') }, S('只解除暂停（不恢复数据）')) : null,
            external ? h('span', { className: 'hint' }, `${S('已批准工具')}：${(provider.approvedTools?.[provider.backend] || []).join('、') || S('无')}`) : null,
            external ? h('button', { className: 'ghost', type: 'button', disabled: busy, onClick: () => askFor(provider.backend) }, S('刷新工具授权')) : null) : null,
        ...(provider?.requests || []).map(row => h('div', { key: row.id, className: 'mem-req' },
          h('h4', null, `${S('插件请求')}：${row.label} → ${row.backend}`),
          h('p', { className: 'hint' }, `${S('备份目录')}：${row.backupDir}`),
          h('p', { className: 'hint' }, `${S('要放行的工具')}：${row.tools?.length ? row.tools.join('、') : S('无')}`),
          h('div', { className: 'mem-actions' },
            h('button', { type: 'button', disabled: busy, onClick: () => act('confirm', row.id) }, row.kind === 'disconnect' ? S('确认断开') : S('确认连接')),
            h('button', { className: 'ghost', type: 'button', disabled: busy, onClick: () => act('deny', row.id) }, S('拒绝'))))),
        ask ? h('div', { className: 'qrovl' }, h('div', { className: 'qrcard', style: { width: 'min(520px,92vw)', textAlign: 'left', borderRadius: '8px' }, role: 'dialog', 'aria-modal': 'true', 'aria-label': ask.backend === 'native' ? S('迁回 fish 并断开') : `${S('连接')} ${target}` },
          h('h4', null, ask.backend === 'native' ? S('迁回 fish 并断开？') : `${S('连接')} ${target}？`),
          h('p', null, S('先保存并验证备份，再迁移日常记忆；目标校验通过后删除源端日常记忆。两边一起切换保存、整理和召回。成长账本、身份和原文档案继续保留。')),
          h('p', { className: 'hint' }, ask.tools.length ? `${S('会放行的工具')}：${ask.tools.join('、')}` : S('不会放行任何工具。')),
          h('button', { type: 'button', disabled: busy, onClick: () => change(ask) }, busy ? S('正在迁移…') : ask.backend === 'native' ? S('确认迁回并断开') : S('确认连接')),
          h('button', { className: 'ghost', type: 'button', disabled: busy, onClick: () => setAsk(null) }, S('取消')))) : null)
    }
