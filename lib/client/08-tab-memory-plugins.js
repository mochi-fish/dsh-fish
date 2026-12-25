      // ---------------------------- 记忆 ----------------------------
      // 把「这一轮她读到的身份文档」导出成一份文件（2026-11-13，用户 m04163）。
      // 只读：读账本、写 out/turn-<时间戳>.md，不改事件流、不进她的提示词；用来回答「她为什么没提到那件事」——身份文档有字数上限，超了是整段不塞。
      // 用 function 声明而不是 const 箭头：这颗按钮挂在「说话」那一组上，而那一组在源码里排得比这里靠前——const 会撞上暂时性死区，整页都渲染不出来。
      async function runTurnExport() {
        setExportBusy(true)
        try { const r = await jpost('/turn/export', {}); setExportNote(r?.ok ? `已写到 ${r.file}（用了 ${r.used} / ${r.budget} 字${r.dropped?.length ? `，裁掉 ${r.dropped.length} 段` : '，没有段被裁'}）` : `没导成：${r?.why || '未知原因'}`) } catch (e) { setExportNote(`没导成：${String(e?.message || e)}`) } finally { setExportBusy(false) }
      }
      const setAP = (patch) => setArchivePanel((p) => ({ ...p, ...patch })); const runArchiveBusy = async (fn) => { setAP({ busy: true }); try { await fn() } catch (e) { setAP({ msg: `操作失败：${String(e?.message || e)}` }) } finally { setAP({ busy: false }) } } // 中途失败也要把 busy 放下来，否则按钮一直灰着。
      const archiveMB = (n) => `${(Number(n || 0) / 1024 / 1024).toFixed(1)} MB`
      // 2026-12-18（审计 3F G24-07）：keepMsg 用于「操作完顺手刷新」，别把操作结果提示冲掉。
      async function loadArchiveUsage(keepMsg = false) { try { const usage = await jget('/archive/usage'); setAP(keepMsg ? { usage } : { usage, msg: '' }) } catch (e) { if (!keepMsg) setAP({ msg: `读取占用失败：${String(e?.message || e)}` }) } }
      async function openArchiveDir() { try { const r = await jpost('/archive-open', {}); setAP({ msg: r?.ok ? '' : (r?.error || '打不开文件夹，路径可以选中复制。') }) } catch (e) { setAP({ msg: `打不开文件夹：${String(e?.message || e)}` }) } }
      async function scanArchive(keepMsg = false) { setAP(keepMsg ? { busy: true } : { busy: true, msg: '正在找旧会话…' }); try { const r = await jget('/archive/candidates?limit=100'); setAP(keepMsg ? { candidates: Array.isArray(r?.candidates) ? r.candidates : [], selected: {}, busy: false } : { candidates: Array.isArray(r?.candidates) ? r.candidates : [], selected: {}, busy: false, msg: '' }) } catch (e) { if (!keepMsg) setAP({ busy: false, msg: `读取候选失败：${String(e?.message || e)}` }) } }
      async function pollArchiveJob(id) {
        try {
          const r = await jget(`/archive/import/${encodeURIComponent(id)}`)
          if (!r?.ok || !r.job) { setAP({ busy: false, job: null, msg: r?.error || '导入任务不见了' }); return }
          setAP({ job: r.job, busy: r.job.status === 'running' })
          if (r.job.status === 'running') { setTimeout(() => pollArchiveJob(id), 700); return }
          const doneMsg = r.job.status === 'cancelled' ? '已取消；已经写进去的原文不会删。' : '导入结束。' // 先等两个刷新都完成，再放终态提示。
          await Promise.all([loadArchiveUsage(true), scanArchive(true)])
          setAP({ busy: false, msg: doneMsg })
        } catch (e) { setAP({ busy: false, msg: `读取导入进度失败：${String(e?.message || e)}` }) }
      }
      async function startArchiveImport() {
        const ids = Object.keys(archivePanel.selected || {}).filter((k) => archivePanel.selected[k])
        if (!ids.length) { setAP({ msg: '先勾选要导入的旧会话。' }); return }
        setAP({ busy: true, msg: '正在启动导入…' })
        try { const r = await jpost('/archive/import', { sessionIds: ids, scene: archivePanel.scene || 'auto' }); if (!r?.ok) { setAP({ busy: false, msg: r?.error || '导入没启动' }); return }; setAP({ job: r.job, msg: '' }); pollArchiveJob(r.job.id) } catch (e) { setAP({ busy: false, msg: `启动导入失败：${String(e?.message || e)}` }) }
      }
      async function cancelArchiveImport() {
        const id = archivePanel.job?.id; if (!id) return
        try { await jpost(`/archive/import/${encodeURIComponent(id)}/cancel`, {}) } catch { /* 下一轮会看到状态 */ }
      }
      async function rebuildArchiveIndex() {
        setAP({ busy: true, msg: '正在重建索引…' })
        try { const r = await jpost('/archive/rebuild', {}); if (!r?.ok) { setAP({ busy: false, msg: r?.error || '重建失败' }); return }; await loadArchiveUsage(true); setAP({ busy: false, msg: `索引重建好了：${r.frameCount} 条原文。` }) } catch (e) { setAP({ busy: false, msg: `重建失败：${String(e?.message || e)}` }) }
      }
      const doctorText = (x) => ({
        'bad-lines': `有 ${x.count} 行读不出来（文件可能被截断；原文不会删）`,
        'duplicate-ids': `有 ${x.count} 条重复 id（查询会去重；重建索引能修）`,
        'missing-fields': `有 ${x.count} 条旧帧缺字段（不影响读）`,
        'index-missing': '索引还没建，点「重建索引」',
        'index-version': `索引版本 ${x.version}，当前需要 ${x.expected}`,
        'state-frames': `计数对不上：state 记 ${x.state} 条，实际 ${x.actual} 条`,
        'state-seq': `会话 ${x.sessionId} 的序号落后：state ${x.state}，实际 ${x.actual}`,
        'pending-unmerged': '有还没并进索引的新原文',
        'read-only-writer': '另一个实例正在写，这个实例只读',
      }[x.code] || x.code)
      async function runArchiveDoctor() {
        setAP({ busy: true, msg: '正在自检…', doctor: null })
        try { setAP({ busy: false, doctor: await jget('/archive/doctor'), msg: '' }) } catch (e) { setAP({ busy: false, msg: `自检失败：${String(e?.message || e)}` }) }
      }
      // 补当前这间房：dry-run / 确认写入在 13-tab-archive-backfill.js（分片行数上限）。
      // 只下一个扁平 JSONL：旁边那份清单记的是分片路径，和它配不上，留着只会让人误会（2026-12-08，用户 m01020）。
      function exportArchive() { const a = document.createElement('a'); a.href = `${API}/archive/export`; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); setAP({ msg: '已开始下载 dsh-fish-archive.jsonl，在浏览器的下载里。' }) }
      // 还原不依赖 prompt：桌面宿主没有输入框，按钮会变成静默失败（2026-12-08，用户 m00909）。
      function toggleRestorePanel() { setAP({ restoreOpen: !archivePanel.restoreOpen, restorePreview: null, msg: '' }) }
      async function pickRestoreDir(which) {
        try { const p = globalThis.__DSH_DIRECTORY_PICKER__; if (!p || typeof p.pick !== 'function') { setAP({ msg: '这里打不开文件夹选择器，把完整路径粘进框里也行。' }); return } const dir = await p.pick(); if (dir) setAP(which === 'source' ? { restoreSource: String(dir) } : { restoreTarget: String(dir) }) } catch (e) { setAP({ msg: `打开选择器失败：${String(e?.message || e)}` }) }
      }
      async function restoreDryRun() {
        const sourcePath = String(archivePanel.restoreSource || '').trim(), targetRoot = String(archivePanel.restoreTarget || '').trim()
        if (!sourcePath || !targetRoot) { setAP({ msg: '备份文件夹和空目录都要先选好。' }); return }
        setAP({ busy: true, msg: '正在预检…', restorePreview: null })
        try {
          const d = await jpost('/archive/restore', { sourcePath, targetRoot, dryRun: true }) // 先预检再让用户点确认：选错目录只能手动删（2026-12-08，用户 m11860）。
          if (!d?.ok) { setAP({ busy: false, msg: d?.error || '预检失败' }); return }
          setAP({ busy: false, restorePreview: { ...d, sourcePath, targetRoot }, msg: '' })
        } catch (e) { setAP({ busy: false, msg: `预检失败：${String(e?.message || e)}` }) }
      }
      async function restoreCommit() {
        const p = archivePanel.restorePreview; if (!p) return
        setAP({ busy: true, msg: '正在还原…' })
        try {
          const r = await jpost('/archive/restore', { sourcePath: p.sourcePath, targetRoot: p.targetRoot, dryRun: false })
          setAP({ busy: false, restorePreview: null, msg: r?.ok ? `还原好了：${r.written} 条原文写进 ${p.targetRoot}；跳过重复 ${r.duplicates} 条、校验失败 ${r.skipped} 个文件。` : (r?.error || '还原失败') })
        } catch (e) { setAP({ busy: false, msg: `还原失败：${String(e?.message || e)}` }) }
      }
      const archiveDayOf = (ms) => {
        const d = new Date(Number(ms) || 0)
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      }
      function closeArchiveCandidates() { setAP({ candidates: null, selected: {}, dateFrom: '', dateTo: '', rangeAnchor: '', calOpen: false, msg: '' }) }
      function selectArchiveRange(from, to) {
        const lo = from <= to ? from : to
        const hi = from <= to ? to : from
        setArchivePanel((p) => {
          const selected = {}
          for (const c of (p.candidates || [])) {
            if (c.current) continue
            const day = archiveDayOf(c.mtime)
            if (day >= lo && day <= hi) selected[c.sessionId] = true
          }
          const n = Object.keys(selected).length
          return { ...p, dateFrom: lo, dateTo: hi, rangeAnchor: lo, selected, calOpen: false, msg: `已按日期选中 ${n} 个会话。` }
        })
      }
      function selectAllArchive() {
        setArchivePanel((p) => {
          const selected = {}
          for (const c of (p.candidates || [])) if (!c.current) selected[c.sessionId] = true
          return { ...p, dateFrom: '', dateTo: '', rangeAnchor: '', selected, calOpen: false, msg: `已选中 ${Object.keys(selected).length} 个会话。` }
        })
      }
      function clearArchiveSelection() {
        setAP({ selected: {}, dateFrom: '', dateTo: '', rangeAnchor: '', calOpen: false, msg: '已清空勾选。' })
      }
      function pickArchiveDay(day) {
        const p = archivePanel
        if (!p.rangeAnchor || (p.dateFrom && p.dateTo)) {
          setAP({ dateFrom: day, dateTo: '', rangeAnchor: day, selected: {}, msg: '再点一天作为结束；同一天也可以。' })
          return
        }
        const lo = day < p.rangeAnchor ? day : p.rangeAnchor
        const hi = day < p.rangeAnchor ? p.rangeAnchor : day
        selectArchiveRange(lo, hi)
      }
      function archiveCalendar() {
        const candidates = archivePanel.candidates || []
        const latest = candidates[0]?.mtime ? archiveDayOf(candidates[0].mtime) : ''
        const month = /^\d{4}-\d{2}$/.test(String(archivePanel.calMonth || ''))
          ? archivePanel.calMonth
          : (calMonthOf(archivePanel.dateFrom) || calMonthOf(latest) || calMonthOf(archiveDayOf(Date.now())))
        const first = /^\d{4}-\d{2}$/.test(month)
          ? new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1)
          : null
        const lead = first ? (first.getDay() + 6) % 7 : 0
        const total = first ? new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate() : 0
        const cells = []
        for (let i = 0; i < lead; i += 1) cells.push(h('span', { key: `pad${i}`, style: calCell }))
        for (let d = 1; d <= total; d += 1) {
          const day = `${month}-${String(d).padStart(2, '0')}`
          const inRange = archivePanel.dateFrom && archivePanel.dateTo
            && day >= archivePanel.dateFrom && day <= archivePanel.dateTo
          const edge = day === archivePanel.dateFrom || day === archivePanel.dateTo
          cells.push(h('button', {
            key: day,
            disabled: archivePanel.busy,
            title: edge ? '点这一天重新开始选范围' : '点这一天作为开始或结束',
            onClick: () => pickArchiveDay(day),
            style: {
              ...calCell,
              background: inRange ? 'rgba(127,127,127,.16)' : undefined,
              borderColor: edge ? 'var(--dsw-alias-state-business-primary)' : undefined,
              fontWeight: edge ? 600 : undefined,
            },
          }, String(d)))
        }
        return h('div', {
          className: 'calwrap',
          style: {
            display: 'inline-block', marginTop: '6px', padding: '8px 10px',
            border: '1px solid rgba(128,128,128,.28)', borderRadius: '8px',
          },
        },
          h('div', { className: 'row', style: { alignItems: 'center', flexWrap: 'wrap', gap: '6px' } },
            h('button', { disabled: archivePanel.busy || !month, onClick: () => setAP({ calMonth: calShiftMonth(month, -1) }) }, '‹'),
            h('span', { style: { minWidth: '86px', textAlign: 'center' } }, calMonthTitle(month)),
            h('button', { disabled: archivePanel.busy || !month, onClick: () => setAP({ calMonth: calShiftMonth(month, 1) }) }, '›'),
            h('button', { disabled: archivePanel.busy || !latest, onClick: () => setAP({ calMonth: calMonthOf(latest) }) }, '最近')),
          h('div', {
            className: 'cal',
            style: { display: 'grid', gridTemplateColumns: 'repeat(7, 30px)', gap: '2px', marginTop: '6px', alignItems: 'center' },
          },
            ...CAL_WEEK.map((w) => h('span', { key: w, className: 'dim', style: { ...calCell, height: '20px', lineHeight: '20px' } }, w)),
            ...cells))
      }
      function archiveDateFilter() {
        const today = archiveDayOf(Date.now())
        const daysAgo = (n) => archiveDayOf(Date.now() - n * 86400000)
        return h('div', {
          style: { margin: '6px 0', padding: '8px', border: '1px solid rgba(127,127,127,.18)', borderRadius: '8px' },
        },
          h('div', { className: 'row', style: { alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
            h('span', { className: 'hint' }, S('按时间选')),
            h('input', {
              type: 'date', value: archivePanel.dateFrom || '', style: { maxWidth: '150px' },
              title: '起始日期',
              onChange: (e) => {
                const v = calReadDay(e.target.value)
                if (!v) return
                if (archivePanel.dateTo) selectArchiveRange(v, archivePanel.dateTo)
                else setAP({ dateFrom: v, rangeAnchor: v })
              },
            }),
            h('span', { className: 'hint' }, '—'),
            h('input', {
              type: 'date', value: archivePanel.dateTo || '', style: { maxWidth: '150px' },
              title: '结束日期',
              onChange: (e) => {
                const v = calReadDay(e.target.value)
                if (!v) return
                if (archivePanel.dateFrom) selectArchiveRange(archivePanel.dateFrom, v)
                else setAP({ dateTo: v, rangeAnchor: v })
              },
            }),
            h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => selectArchiveRange(daysAgo(6), today) }, S('近 7 天')),
            h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => selectArchiveRange(daysAgo(29), today) }, S('近 30 天')),
            h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: selectAllArchive }, S('全部')),
            h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: clearArchiveSelection }, S('清空')),
            h('button', {
              className: 'ghost', disabled: archivePanel.busy,
              onClick: () => setAP({ calOpen: !archivePanel.calOpen, calMonth: archivePanel.calMonth || calMonthOf(archivePanel.dateFrom) || calMonthOf(today) }),
            }, S(archivePanel.calOpen ? '收起日历' : '日历选范围'))),
          h('p', { className: 'hint', style: { margin: '4px 0' } },
            archivePanel.dateFrom
              ? `已选时间：${archivePanel.dateFrom}${archivePanel.dateTo ? ` — ${archivePanel.dateTo}` : '（再选结束日）'}`
                + ` · 已勾选 ${Object.values(archivePanel.selected || {}).filter(Boolean).length} 个`
              : S('点日期或日历选一段；选完会直接勾上范围内、除当前书房外的会话。')),
          archivePanel.calOpen ? archiveCalendar() : null)
      }
      const memoryPage = h('div', { className: 'page' }, h(MemoryProviderControl, { backend: state?.config?.memory?.backend }),
        group('会话与身份',
          S('会话聊多久换新，换的时候带几轮原话，她每轮读到的身份段多长。'),
          h('div', { className: 'grid2' },
            Num({ label: '聊满多少轮换新会话', value: rotateAfter, onChange: setRotateAfter, min: 0, max: 500, unit: '轮',
              hint: S('聊满这个轮数之后，还要等一次停顿才换：最后一句话过去 20 分钟没人接，下一轮开头换新会话；如果一直连着聊，最多再延 10 轮强制换。所以换房总落在对话的缝隙里，不会从话中间切开。默认 120。0 = 永不换——那条会话会一直聊到宿主上下文撑不住为止，之后这一轮会直接失败（不会自动换）。换的时候带过去的是最近几轮原话（「上次我们说到这」）和还挂着的事，带几轮由下面那一项决定；身份段本来每轮都有，不用另带。') }),
            // 2026-11-17 用户 m04639：A+C。carry 真的决定摆几轮，设置用档位而不是裸数字；
            // 2026-12-08 用户 m10625：改成上限。固定 8～9 槽之后还有余量才继续往前找，
            // 所以 6/12 不是“硬摆 6/12 轮”，而是“最多 6/12 轮，整页 2000 字先顶住”。
            Sel({ label: '换新会话时最多带几轮原话',
              value: carryTurns,
              onChange: (v) => setCarryTurns(Number(v)),
              options: [...new Set([0, 3, 6, 12, Number(carryTurns)])].filter((v) => Number.isFinite(v)).sort((a, b) => a - b),
              fmt: (v) => `${Number(v)} 轮`,
              hint: S('0 = 不带；1 只带刚才，2–3 再往前补；4 起固定摆 8～9 槽：刚才 1 轮 + 我做到哪 3 条 + 对话 3 条（你 2、群友 1）+ 还挂着 2 条，还有余量再往前找原话。整页最多 2000 字，短句多带、长句少带。带得越多，第一轮越贵，也越容易接着旧话题说；更早的事用 her_archive 翻。') }),
            Num({ label: '身份段字数', value: docBudget, onChange: setDocBudget, min: 1800, max: 8000, step: 100, unit: '字',
              hint: S('管「你是谁、这些天、判断、认识的人」这部分的字数，不含工具说明和固定尾段。默认 3800：现在约用 3300，留 400–500 给新判断；超了先省次要段，不删事件。1800 会丢段，8000 以上只是多付 token。') }))),
        group(S('她怎么看见自己'),
          S('一句是最近说过的话，一份是这一阵站住的东西。都只给她自己看，不改判断。'),
          h('div', { className: 'grid2 two' },
            Toggle({ label: S('最近说过的一句话'), on: echoOn,
              onChange: (v) => { setEchoOn(v); patchGroup('memory', { echo: v }) },
              hint: S('身份段末尾摆一句她自己说过、但没认领的话，最多 1 条、21 天内。关掉只是不再摆，那些话仍在账本里，她用 her_recall 翻得到。') }),
            Toggle({ label: S('这一阵的她（只读）'), on: soulOn,
              onChange: (v) => { setSoulOn(v); patchGroup('soul', { enabled: v }) },
              hint: S('打开后多一个 her_soul：隔了几天、换了房、接不上时，她自己看一眼「站住什么、最近怎么看、下次先接什么」。只读，不改判断、不进身份段、不写新账。关着时她不知道有这个工具。') }))),
        group(S('她留下的记录'),
          S('她愿意留才留；不写也不影响记忆和判断。'),
          h('div', { className: 'grid2 two' },
            Toggle({ label: S('日记里带一句心情'), on: moodOn,
              onChange: (v) => { setMoodOn(v); patchGroup('mood', { enabled: v }) },
              hint: S('她写日记时可以顺手标一个主类：怕 / 想要 / 气 / 羞 / 松 / 说不清。只作她自己的记录，不进判断、不进身份段；一天最多一条。') }),
            Toggle({ label: S('记下一个画面'), on: sceneOn,
              onChange: (v) => { setSceneOn(v); patchGroup('scene', { enabled: v }) },
              hint: S('打开后多一个 her_scene：一个物件、一句原话、一个动作，30–80 字。只作她自己的记录，不进判断；平时翻回忆不会混进来，要专门找才看得到。') }))),
        group(S('对话原文（本地跨会话记忆）'),
          S('每一轮对话都留一份原文，她能按需回查；是聊天记录，不是人物记忆，也不进身份段。'),
          h('div', { className: 'grid2 two' },
            Toggle({ label: S('记下对话原文'), on: archiveOn,
              onChange: async (v) => {
                setArchiveOn(v)
                if (!v) { await patchGroup('archive', { enabled: false }); return }
                await patchGroup('archive', { enabled: true })
              },
              hint: S('打开后，每一轮对话都留一份原文档案，她可以用 her_archive 按词/日期回查。只记说过的话和做过的工具动作，不记思考过程；凭据写入前会抹掉。默认关。') }),
            Toggle({ label: S('群聊房也存原文'), on: archiveGroupOn,
              onChange: (v) => { setArchiveGroupOn(v); patchGroup('archive', { includeGroup: v }) },
              hint: S('默认只存书房和私聊；打开后群聊房的逐轮原文也进档案（这是聊天记录，不是人物记忆）。群友的话会一起留在本机，撤回不了，只停新的。') })),
          h('div', { style: { marginTop: '8px' } }, Toggle({ label: S('旧房默认按书房导入'), on: archivePanel.oldAsDesk === true, onChange: (v) => { setAP({ oldAsDesk: v }); patchGroup('archive', { oldImportAsDesk: v }) }, hint: S('旧会话没有来源时按书房算；旧群房也没有来源，确认这批全是书房再开。默认关。') })),
          h('div', { style: { marginTop: '8px' } }, archiveBackfillToggle(archivePanel, setArchivePanel, (v) => patchGroup('archive', { backfillCurrent: v }), Toggle)),
          h('div', { style: { marginTop: '8px' } },
            archivePanel.usage?.writer && archivePanel.usage.writer.ok === false
              ? h('p', { className: 'hint', style: { color: '#c0562f' } }, S(archivePanel.usage.writer.reason || '另一个实例正在写档案；这个实例只读。')) : null,
            archiveOn && !archiveHearEveryAdjusted
              ? h('div', { style: { margin: '8px 0', padding: '10px', border: '1px solid rgba(127,127,127,.35)', borderRadius: '8px' } },
                h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, S('先说明白：档案和「记你原话的间隔」有重叠')),
                h('p', { className: 'hint', style: { margin: '4px 0' } }, S('档案会逐句保存每一轮对话的原文（包括当前这一间），只存在本机；不主动翻 her_archive 时看不到。')),
                h('p', { className: 'hint', style: { margin: '4px 0' } }, S('「记你原话的间隔」是把你的原话抽样写进事件流，平时回忆时可能用到；两个都开，你的原话会各存一份。')),
                h('div', { className: 'row', style: { gap: '8px', flexWrap: 'wrap', marginTop: '8px' } },
                  h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => runArchiveBusy(async () => { setHearEvery(0); await patchGroup('memory', { hearEvery: 0 }); setArchiveHearEveryAdjusted(true); await patchGroup('archive', { enabled: true, hearEveryAdjusted: true }); await loadArchiveUsage() }) }, S('开档案，并把间隔设为 0（推荐）')),
                  h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => runArchiveBusy(async () => { setArchiveHearEveryAdjusted(true); await patchGroup('archive', { enabled: true, hearEveryAdjusted: true }); await loadArchiveUsage() }) }, S('保留间隔，只开档案')),
                  h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => runArchiveBusy(async () => { setArchiveOn(false); await patchGroup('archive', { enabled: false }) }) }, S('先不开'))))
              : null,
            archiveOn && archiveHearEveryAdjusted && archivePanel.usage?.provider?.needsChoice
              ? h('div', { style: { margin: '8px 0', padding: '10px', border: '1px solid rgba(127,127,127,.35)', borderRadius: '8px' } },
                h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, S('检测到 trillion-context')),
                h('p', { className: 'hint', style: { margin: '4px 0' } },
                  S('它现在也能被 her_archive 只读检索（要指定房间、只分她/不是她）。可以只用本地、只用 trillion，或两个都存；两个都存时查原文仍用本地，不合并两边结果。')),
                h('div', { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
                  h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => runArchiveBusy(async () => { await patchGroup('archive', { provider: 'native' }); await loadArchiveUsage() }) }, S('只用本地（推荐）')),
                  h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => runArchiveBusy(async () => { await patchGroup('archive', { provider: 'trillion' }); await loadArchiveUsage() }) }, S('只用 trillion')),
                  h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => runArchiveBusy(async () => { await patchGroup('archive', { provider: 'auto', trillionChoice: 'both' }); await loadArchiveUsage() }) }, S('两个都存（本地 + trillion）'))),
                h('p', { className: 'hint', style: { margin: '6px 0 0' } },
                  S('选「先用本地」时，建议先在插件页关掉 trillion，或不要放行它的检索工具，避免两个工具重复。我们不自动改第三方插件的工具白名单。')))
              : null,
            Sel({ label: '原文从哪儿来', value: (() => { const p = archivePanel.usage?.provider || {}; return p.mode === 'native' ? 'native' : p.mode === 'trillion' ? 'trillion' : p.choice === 'both' ? 'both' : p.choice === 'local' ? 'native' : 'auto' })(),
              onChange: async (v) => {
                setAP({ provider: v })
                const patch = v === 'both' ? { provider: 'auto', trillionChoice: 'both' } : v === 'auto' ? { provider: 'auto', trillionChoice: 'unset' } : { provider: v }
                await patchGroup('archive', patch); loadArchiveUsage()
              },
              options: ['auto', 'native', 'trillion', 'both'],
              fmt: (v) => v === 'auto' ? '自动（推荐）' : v === 'native' ? '只用本地' : v === 'trillion' ? '只用 trillion' : '两个都存（本地 + trillion）',
              hint: S('自动：本机没检测到 trillion 时写本地；检测到会先停写，等你在下面的「检测到 trillion-context」里选一种。只用本地：不管有没有 trillion，原文都写在本机 archive/。只用 trillion：不写本机，her_archive 直接查 trillion 的原文账本；要先指定房间，也不能按名字或场合筛。两个都存：本地照写，trillion 自己也有一份；查原文仍用本地，不合并两边结果。') })),
          archiveProviderHint(archivePanel),
          h('p', { className: 'hint' }, S('档案在本机数据文件夹的 archive/ 下（通常是 ~/.dsh-fish/archive/）。只增不删，会越来越大；换电脑、重装、备份都要自己管。')),
          h('div', { style: { marginTop: '10px', padding: '10px', border: '1px solid rgba(127,127,127,.25)', borderRadius: '8px' } },            h('div', { className: 'row', style: { alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
              h('span', { className: 'hint', style: { flex: '1', minWidth: '220px' } },
                archivePanel.usage?.dir
                  ? `文件夹：${archivePanel.usage.dir}`
                  : S('点「刷新占用」读取档案位置和大小。')),
              h('button', { className: 'ghost', onClick: openArchiveDir, disabled: !archivePanel.usage?.dir }, S('打开文件夹')),
              h('button', { className: 'ghost', onClick: loadArchiveUsage, disabled: archivePanel.busy }, S('刷新占用'))),
            h('p', { className: 'hint', style: { margin: '6px 0' } },
              archivePanel.usage
                ? `已存 ${archiveMB(archivePanel.usage.bytes)} · ${Number(archivePanel.usage.frames) || 0} 条原文 · ${Number(archivePanel.usage.sessions) || 0} 个会话`
                  + (archivePanel.usage.quality ? ` · 有依据 ${Number(archivePanel.usage.quality.refsFrames) || 0} 帧 · 有工具 ${Number(archivePanel.usage.quality.toolFrames) || 0} 帧 · 房间名 ${Number(archivePanel.usage.quality.roomsResolved) || 0}/${Number(archivePanel.usage.sessions) || 0}` : '')
                  + (archivePanel.usage.overLimit ? ` · 已超过 ${archivePanel.usage.maxMB} MB 提醒线` : '')
                  + (Number(archivePanel.usage.skips7d) > 0 ? ` · 近 7 天有 ${Number(archivePanel.usage.skips7d)} 轮没落档（${Object.entries(archivePanel.usage.skipReasons || {}).map(([k, v]) => `${({ busy: '上轮没结完', stopped: '会话已停', sealed: '房间封存', writer: '另一实例在写', provider: '提供方不可用', locked: '等锁超时', seq: '编号没落盘' })[k] || k} ${v}`).join('、')}）` : '')
                : S('占用还没读。')),
            h('div', { className: 'row', style: { gap: '8px', flexWrap: 'wrap', margin: '6px 0' } },
              archiveRemoteOnly(archivePanel) ? null : h('button', { className: 'ghost', onClick: scanArchive, disabled: archivePanel.busy }, S(archivePanel.candidates ? '刷新列表' : '导入旧会话')),
              archiveRemoteOnly(archivePanel) ? null : archiveBackfillButton(archivePanel, setArchivePanel, archiveOn),
              archivePanel.candidates ? h('button', { className: 'ghost', onClick: closeArchiveCandidates, disabled: archivePanel.busy }, S('收起列表')) : null,
              h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => toggleRoomSearch(archivePanel, setArchivePanel) }, S('旧房检索')),
              h('button', { className: 'ghost', onClick: exportArchive }, S('导出备份')),
              archiveRemoteOnly(archivePanel) ? null : h('button', { className: 'ghost', onClick: toggleRestorePanel, disabled: archivePanel.busy }, S('还原到空目录'))),
            archiveRemoteOnly(archivePanel) ? null : h('p', { className: 'hint', style: { margin: '0 0 6px' } }, S('导入旧会话：挑她以前的对话补进记忆库（含已归档）。导出备份：把原文打包成一个文件，换电脑时带走。还原到空目录：把备份包写进另一个空目录，不覆盖现在的记忆库。当前这间房你直接看上下文；换过房、上下文被压缩、或想翻别的房，再用 her_archive。')),
            archiveBackfillPreviewView(archivePanel, setArchivePanel),
            h('div', { style: { marginTop: '10px', paddingTop: '8px', borderTop: '1px solid rgba(127,127,127,.18)' } }, h('div', { className: 'row', style: { gap: '8px', flexWrap: 'wrap', marginBottom: '6px' } },
                h('button', { className: 'ghost', onClick: rebuildArchiveIndex, disabled: archivePanel.busy }, S('重建索引')),
                h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: runArchiveDoctor }, S('自检'))),
              archiveRemoteOnly(archivePanel) ? null : archiveClearView(archivePanel, setArchivePanel)),
            !archiveRemoteOnly(archivePanel) && archivePanel.restoreOpen ? h('div', { style: { margin: '6px 0', padding: '8px', background: 'rgba(127,127,127,.08)', borderRadius: '6px' } },
                h('p', { className: 'hint', style: { margin: '0 0 4px' } }, S('选「导出备份」下载到的那个文件夹，再选一个空目录（换电脑或换目录时用）。只写这个空目录，不碰现在的记忆库。')),
                h('p', { className: 'hint', style: { margin: '0 0 4px' } }, S('还原出来的是 archive/ 目录；换到新电脑、那边还没有记忆时，把它放进新电脑的数据文件夹就能接着用。')),
                h('div', { className: 'row', style: { gap: '6px', marginBottom: '4px' } }, h('input', { placeholder: S('备份所在文件夹（里面是 dsh-fish-archive.jsonl）'), value: archivePanel.restoreSource || '', onInput: (e) => setAP({ restoreSource: e.target.value }), style: { flex: '1', minWidth: '0' } }),
                  h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => pickRestoreDir('source') }, S('选择…'))),
                h('div', { className: 'row', style: { gap: '6px', marginBottom: '4px' } },
                  h('input', { placeholder: S('还原到哪个空目录（不能是当前数据文件夹）'), value: archivePanel.restoreTarget || '', onInput: (e) => setAP({ restoreTarget: e.target.value }), style: { flex: '1', minWidth: '0' } }),
                  h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: () => pickRestoreDir('target') }, S('选择…'))),
                h('div', { className: 'row', style: { gap: '8px' } },
                  h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: restoreDryRun }, S('先检查（不写入）')), archivePanel.restorePreview ? h('button', { disabled: archivePanel.busy, onClick: restoreCommit }, S('确认还原')) : null,
                  h('button', { className: 'ghost', disabled: archivePanel.busy, onClick: toggleRestorePanel }, S('收起'))),
                archivePanel.restorePreview ? h('p', { className: 'hint', style: { margin: '4px 0 0' } }, `将写入 ${Math.max(0, (archivePanel.restorePreview.frames || 0) - (archivePanel.restorePreview.duplicates || 0))} 条；重复 ${archivePanel.restorePreview.duplicates || 0} 条跳过；校验失败 ${archivePanel.restorePreview.skipped || 0} 个文件。目标：${archivePanel.restorePreview.targetRoot}`) : null)
              : null,
            archivePanel.doctor
              ? h('div', { style: { margin: '6px 0', padding: '8px', background: 'rgba(127,127,127,.08)', borderRadius: '6px' } },
                h('p', { style: { margin: '0 0 4px', fontWeight: 600 } }, archivePanel.doctor.ok && !(archivePanel.doctor.issues || []).length ? `自检通过：${archivePanel.doctor.frames || 0} 条原文，索引和计数对得上。` : `自检完成：发现 ${archivePanel.doctor.issues?.length || 0} 个要处理的问题：`),
                ...(archivePanel.doctor.issues || []).map((x, i) => h('p', { key: i, className: 'hint', style: { margin: '2px 0' } }, `· ${doctorText(x)}`)),
                (archivePanel.doctor.issues || []).some((x) => ['index-missing', 'index-version', 'state-frames', 'state-seq', 'pending-unmerged'].includes(x.code))
                  ? h('button', { className: 'ghost', style: { marginTop: '6px' }, disabled: archivePanel.busy, onClick: rebuildArchiveIndex }, S('按上面的问题重建索引')) : null)
              : null,
            archiveRoomPanelView(archivePanel, setArchivePanel),
            !archiveRemoteOnly(archivePanel) && archivePanel.candidates
              ? h('div', null,
                h('p', { className: 'hint', style: { margin: '6px 0' } },
                  S((archivePanel.candidates || []).length ? '勾选要补进来的鱼家旧会话（含已归档）；别的项目会话不列。当前书房已经由实时记录接管，不在这里重复导。鼠标停在会话上可以看到它的 id。' : '没找到大肥鱼家里的旧会话（含归档）。')),
                archiveDateFilter(),
                h('div', { style: { maxHeight: '180px', overflow: 'auto', marginBottom: '6px' } },
                  ...(archivePanel.candidates || []).map((c) => {
                    const sid = String(c.sessionId || '')
                    const title = String(c.title || '').trim() || S('未命名对话')
                    return h('label', {
                      key: sid,
                      className: 'row',
                      title: `会话 id：${sid}`,
                      style: { gap: '6px', alignItems: 'flex-start', marginBottom: '6px', opacity: c.current ? 0.55 : 1 },
                    },
                      h('input', {
                        type: 'checkbox',
                        checked: Boolean(archivePanel.selected?.[sid]),
                        disabled: Boolean(c.current) || archivePanel.busy,
                        onChange: (e) => setArchivePanel((p) => ({
                          ...p,
                          selected: { ...(p.selected || {}), [sid]: Boolean(e.target.checked) },
                        })),
                      }),
                      h('span', { style: { flex: '1', minWidth: '0', wordBreak: 'break-word' } },
                        h('div', { style: { fontWeight: 500 } }, `${title}${c.current ? '（当前书房）' : ''}${c.archived && !c.current ? '（归档）' : ''}`),
                        h('div', { className: 'hint', style: { fontSize: '11px', marginTop: '2px' } },
                          `${new Date(Number(c.mtime) || 0).toLocaleDateString()} · ${archiveMB(c.bytes)}`
                          + `${Number(c.importedSeq) > 0 ? ` · 已导到第 ${c.importedSeq} 轮` : ''}`)))
                  })),
                h('div', { className: 'row', style: { gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, h('span', { className: 'hint' }, S('这一批的来源')), h('select', { value: archivePanel.scene || 'auto', disabled: archivePanel.busy, onChange: (e) => setAP({ scene: e.target.value }) }, ...[['auto', '自动判断'], ['desk', '书房'], ['private', '私聊'], ['group', '群聊'], ['external', '外部/转述'], ['unknown', '来源不明']].map(([v, label]) => h('option', { key: v, value: v }, S(label)))), h('button', { className: 'ghost', onClick: startArchiveImport, disabled: archivePanel.busy }, S('导入选中的会话'))))
              : null,
            archivePanel.job
              ? h('p', { className: 'hint', style: { margin: '6px 0' } },
                `第 ${Math.min(Number(archivePanel.job.done || 0) + 1, Number(archivePanel.job.total || 0))}/${Number(archivePanel.job.total || 0)} 个会话`
                + ` · 已导入 ${Number(archivePanel.job.imported || 0)} 轮`
                + (archivePanel.job.current
                  ? ` · 当前 ${(archivePanel.candidates || []).find((x) => x.sessionId === archivePanel.job.current)?.title || '这条会话'}`
                  : '')
                + (archivePanel.job.failed?.length ? ` · 失败 ${archivePanel.job.failed.length} 个` : ''))
              : null,
            h('div', { className: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
              archivePanel.job?.status === 'running'
                ? h('button', { className: 'ghost', onClick: cancelArchiveImport }, S('取消导入'))
                : null,
              archivePanel.msg ? h('span', { className: 'hint' }, archivePanel.msg) : null))),
        // 2026-12-25（用户 m03887）：DSH 原生设置「记忆」页的书架开关；放在「对话原文」后面。
        group(S('她的书架'), S('她自己的书架：收下你这一轮递来的 .txt，按书签读原文、记旁注；只在自己家里、只有你能用。'), h('div', { className: 'grid2 two' }, Toggle({ label: S('打开她的书架'), on: shelfOn, onChange: (v) => { setShelfOn(v); patchGroup('shelf', { enabled: v }) }, hint: S('打开后多一个 her_shelf：只收你在会话里这一轮递给她的 txt（拖入、选择文件或 @ 路径都算），原文按书签续读，不摘要、不改写，还能记旁注和退书。只在书房里、只有你递来的书能用；关着时工具和提示词里都不出现。默认关。') }))),
        group(S('认识群聊里的人'),
          S('只记认人的凭据：她跟谁说过话、谁对她说过什么；不是聊天记录。要存群聊全文，用上面的「对话原文」。'),
          h('div', { className: 'grid2 two' },
            Toggle({ label: S('记下她跟群友说过的话'), on: peopleHerWords,
              onChange: (v) => { setPeopleHerWords(v); patchGroup('people', { others: { enabled: v } }) },
              hint: S('打开后，只留她跟群友说过的一句凭据（每天最多 8 条、每条 300 字、同一个人一天一条），用来认人；不会把整段群聊存下来。要存原文，用上面的「对话原文」。没有接群聊桥就没有东西可记；关掉后她的身份文档里只看得到你，已经记下的不删，她自己记下的名单照旧还在，重新打开都会回来。') }),
            Toggle({ label: S('记下群友说过的话'), on: peopleOthersWords,
              onChange: (v) => { setPeopleOthersWords(v); patchGroup('people', { others: { rememberOthers: v } }) },
              hint: S('打开后，只留群友对她说过的一句凭据（每天最多 5 条、每条 160 字、同一个人一天一条），用来认人；不是聊天记录，也不进判断。要存原文，用上面的「对话原文」。群里的原话写进去撤不回来，默认关；关掉只停以后的新凭据，已经记下的不删。') }))),
        group(S('她记得多少'),
          S('身份段用了多少字，以及判断、矛盾、立场等计数。'),
          h('div', { className: 'grid2', style: { marginBottom: '10px' } },
            Num({ label: '眼前的判断条数', value: beliefsShown, onChange: setBeliefsShown, min: 1, max: 8, unit: '条',
              hint: S('每轮逐条给她看几条最显著的判断，其余折成一行。要消耗更多 token，默认推荐 3。') }),
            Num({ label: '记你原话的间隔', value: hearEvery, onChange: setHearEvery, min: 0, max: 50, unit: '轮',
              hint: S('每隔这么多轮，记下你那一轮最长的一句原话，不加解释、不改写。群聊不按间隔：你在群里说的每条都记最长的一句。0 为不记，群聊里也一样。注意这是「她回忆时用到的旁听」，不是原文档案——上面的「对话原文」开着时，原话照样逐轮存进档案。') })),
          !mem ? h('p', { className: 'empty' }, '读取中…')
            : h('div', null,
                h('div', { className: 'row', style: { alignItems: 'center', gap: '10px' } },
                  h('div', { className: 'bar', style: { flex: '1', height: '8px', background: 'rgba(127,127,127,.25)', borderRadius: '4px', overflow: 'hidden' } },
                    h('div', {
                      style: {
                        width: `${Math.round((mem.selfDoc?.usedRatio ?? 0) * 100)}%`,
                        height: '100%',
                        background: (mem.selfDoc?.usedRatio ?? 0) > 0.95 ? '#c0562f' : '#4a7',
                      },
                    })),
                  h('span', { className: 'dim' },
                    `${mem.selfDoc?.chars ?? 0} / ${mem.selfDoc?.budget ?? 0} 字`)),
                // 2026-11-24（用户 m06175）：光有上面那条用量，看不出「为什么这段不见了、
                // 下次会先丢什么」。这里把放不下时的次序直接写出来——真身是
                // lib/persona.js 的 OPTIONAL_ORDER（只排可选段，核心段位置不动），
                // 改那边的时候记得回来对一遍。
                h('div', { style: { fontSize: '12px', lineHeight: '1.8', marginTop: '8px', opacity: 0.85 } },
                  h('div', null, '放不下时按这个次序一段一段往里放，先放前面的；轮到哪一段放不下，先换短版，短版也放不下才整段撤掉（字数额够了它会自己回来）：'),
                  h('div', { className: 'dim', style: { marginTop: '2px' } },
                    S('1 最近说过的几句话 → 2 你自己说过的话 → 3 两句话对不上 → 4 说法变过 → 5 没定的事 → 6 你拒绝过 → 7 你被打脸过 → 8 你对自己的说法 → 9 你读到的一句话 → 10 你反复想起过的事 → 11 她曾想让你改掉她 → 12 有些事你想不起来了 → 13 更早以前')),
                  h('div', { className: 'dim', style: { marginTop: '2px' } },
                    S('排在这份名单前面的几段永远都在（她是谁、现在、不能做的、认识的人那一节、你说的事和她的判断），字数再紧也不挤掉。')),
                  // 2026-12-07（用户 m04173 / m04673）：这几段的位置是排出来的，不是随便摆的——
                  // 会变的都挪到工具段之后，她每轮读到的前半截才不会被一遍遍带掉；
                  // 这一串内部再按「越少变的越靠前、越常变的越靠后」排（lib/identity.js 的 VOLATILE_ORDER）。
                  // 改 VOLATILE_HEADINGS / VOLATILE_ORDER 时记得回来对一遍。
                  h('div', { className: 'dim', style: { marginTop: '2px' } },
                    S('真正读的顺序是：她是谁、不能做的、看到听到的、你说的事这些不常变的在前，接着是工具清单，再往后才是「你被打脸过」「你对自己的说法」「你认识的人」「现在」「这些天」「你读到的一句话」「我做过的事」「你自己说过的话」「更早以前」这些会变的——越常变的越靠后，这样她一开口、一用工具，只有尾巴那一小截跟着动。放在靠后不是被压下去，她读到最后反而更留意。')),
                  h('div', { className: 'dim', style: { marginTop: '2px' } },
                    S('其中「你自己说过的话」每轮只逐条摆最显著的几条，再往前的折成一行，更早的只剩一句「还有 N 条」——原文一直都在，她能按关键词捞回来。'))),
                h('div', { style: { fontSize: '12px', lineHeight: '1.9', marginTop: '8px', opacity: 0.85 } },
                  // 2026-11-23（外部报告）：这一段是可选段，字数不够时会被整段挤掉。
                  // 以前不管有没有挤掉都按设置报「最显著的 N 条在眼前」，面板和她真读到的对不上；
                  // 现在后端按装配计划报（beliefsKept / beliefsReason），
                  // 没进文档时还要说清是「字数紧省掉了」还是「判断有专门的段落」。
                  h('div', null, mem.sections?.beliefsKept !== false
                    ? `· 判断：最显著的 ${mem.sections?.beliefsShown ?? 0} 条在眼前，${mem.sections?.beliefsFolded ?? 0} 条折成一行`
                    : mem.sections?.beliefsReason === 'placed'
                      ? S(`· 判断：按主题放在其他段落（共 ${mem.sections?.beliefsTotal ?? 0} 条），这一段没单列`)
                      : mem.sections?.beliefsReason === 'budget'
                        ? `· 判断：这一段这一轮没放下（共 ${mem.sections?.beliefsTotal ?? 0} 条，字数紧时先省它）`
                        : S('· 判断：还没有——这是起点')),
                  // 2026-10-24（P0）：遗忘从"按时间截断"改成"按显著性"，
                  // 并新增两类事实——固化的条数、她认知矛盾的处数。
                  h('div', null, `· 记得很牢 ${mem.sections?.solid ?? 0} 条 · 认知矛盾 ${mem.sections?.tensions ?? 0} 处`),
                  mem.sections?.tensionFirst
                    ? h('div', { className: 'dim' }, `　「${mem.sections.tensionFirst.a}」／「${mem.sections.tensionFirst.b}」`)
                    : null,
                  // 「被推翻」→「认知重构」、「拒绝过」→「勇于拒绝」（2026-10-24 用户改的字）；
                  // 「想改自己」整条删掉（用户：感觉没有意义）。数还在后端，只是不再显示。
                  h('div', null, `· 认知重构 ${mem.sections?.refuted ?? 0} · 勇于拒绝 ${mem.sections?.refused ?? mem.sections?.refusals ?? 0}`),
                  h('div', null, `· 立场 ${mem.sections?.stanceCount ?? 0} 条${(mem.sections?.stanceCount ?? 0) ? `（不做 ${mem.sections?.stanceNevers ?? 0} · 喜欢 ${mem.sections?.stanceLikes ?? 0}）` : ''}`),
                  // 评论区里别人的话（2026-10-24，用户 m02454）：读到 ≠ 认同。
                  // 只有"她也这么说过"才算认下——那一条本来就已经算在判断里了，这里不重复计数。
                  h('div', null, `· 读到别人的说法 ${mem.sections?.voices ?? 0} 条${(mem.sections?.voicesEchoed ?? 0) > 0
                    ? S(`（其中 ${mem.sections.voicesEchoed} 条她后来自己也这么说）`)
                    : ''}`),
                  mem.sections?.voiceLast
                    ? h('div', { className: 'dim' }, `　最近读到：「${mem.sections.voiceLast.text}」${mem.sections.voiceLast.echoed ? S('（她认下了）') : ''}`)
                    : null,
                  // issue #32：口径同面板标题那行——含她读到的别人说法与开局起点，不只她写的。
                  // 日记篇数：diaries 是 diary/ 里还留着的；diariesWritten 含被「日记留多久」清掉的，
                  // 跟身份文档、her_diary 说的「写过几篇」同一个数（issue #67）。两个不一样时都写出来。
                  h('div', { title: '事件流里除系统记账外的条数，和页头的「记录」是同一个数；日记写在文件里，不算在里面，篇数另算。' },
                    `· 记录：${mem.events ?? 0} 条 · 日记 ${mem.diaries ?? 0} 篇${Number(mem.diariesWritten ?? 0) > Number(mem.diaries ?? 0)
                      ? `（一共写过 ${mem.diariesWritten} 篇，更早的按「日记留多久」清掉了）`
                      : ''}`),
                  h('div', null, `· 这条会话：${mem.session?.rotateAfter > 0
                    ? `${mem.session?.roomTurns ?? mem.session?.turns ?? 0} / ${mem.session.rotateAfter} 轮，满了等一次 20 分钟以上的停顿再换`
                    : '不自动换'}`),
                  h('div', null, `· 回头想：${(mem.sleep?.everyDays ?? 0) > 0
                    ? `每 ${mem.sleep.everyDays} 天一次${mem.sleep.last ? `，上次 ${mem.sleep.last}` : ''}`
                    : '不主动想'}`)),
                (mem.selfDoc?.dropped || []).length
                  ? h('p', { className: 'dim', style: { marginTop: '6px' } },
                      `这几段这一轮放不下：${mem.selfDoc.dropped.join('、')}。调大「身份段字数」可以放回来。`)
                  : null,
                h('p', { className: 'dim', style: { marginTop: '8px' } },
                  '记忆深刻的认知详细记录；普通认知只有一句话，超出上下文的不重要记忆被折叠，被模糊（不是完全消失，只是可能记不太清）。被反复提起、或被反复检验过的会固定下来（记得很牢）：身份段里最多列 3 条，字数紧时这一段也可能放不下；90 天没再被提起或检验，就会掉回普通的。固定不代表那句是对的。'),
                h('p', { className: 'dim', style: { marginTop: '6px' } },
                  '为什么这样做？1.节省token成本2.全量记忆等于提示词污染/强调，会让人格的改变无从发生3.在遗忘发生时，什么能够留下来才是更显珍贵的。'))),
        // ---- 记忆体检（0.7.6，2026-10-30 用户 m00342）----
        // 2026-11-26：原来那颗「查一下」换成打开整页记忆图——
        // 顶上两页，「全貌」是这张图，「体检」是原来这些数。数字不再写一遍在这里：
        // 同一份数写两个地方，迟早对不上。
        group('记忆体检',
          S('一张她自己记忆的星图：一圈是一周，四扇区是判断、立场、听说的事、对人的了解。顶上有两页——「全貌」是这张星图，「体检」是原来那些数：这一周拦了几次、改了几次主意、哪几句快忘了、哪几句被推翻了、哪两句互相矛盾。只看，不改。'),
          h('div', { className: 'row', style: { alignItems: 'center' } },
            mapUrl
              ? h('a', {
                  className: 'go',
                  href: mapUrl,
                  target: '_blank',
                  rel: 'noreferrer',
                }, '打开记忆星图', h('span', { className: 'arrow' }, '↗'))
              : h('span', { className: 'dim' }, mapErr ? `记忆星图没起来：${mapErr}` : '正在准备地址……一秒'))),
        // ---- 原来这里的「信箱」卡 2026-10-29（用户 m02105）搬到住所页，改名「她写的小纸条」----
      )
      // 原理页（2026-10-25 用户要求）：两张自制 SVG 讲流程 + 每条设计的理论出处。
      // 图不放客户端（bundle 已经十多万字节），走服务端 `/media/<文件名>.svg` 白名单出图。
      // 措辞规矩：不用男字旁代词；不写「大约多少条」这类只对本机成立的数字。
      // origin：design＝设计时就照着它做的；mixed＝一部分是设计依据、一部分是事后对照；
      // after＝机制先做出来，理论是后来才补的对照。后两种必须写在卡片上，不能含糊成「来自」。
      const theoryCard = (name, from, detail, use, origin = 'design') => h('div', {
        style: {
          padding: '12px 14px',
          border: '0.5px solid var(--dsw-alias-border-l2)',
          borderRadius: '10px',
          background: 'rgba(127,127,127,.04)',
        },
      },
        h('div', { style: { fontWeight: 600, marginBottom: '2px' } }, name),
        h('div', { className: 'hint', style: { margin: '0 0 6px' } },
          origin === 'design' ? `来自：${from}`
            : origin === 'mixed' ? `来自（含事后对照）：${from}`
              : `事后能对上：${from}`),
        origin === 'design' ? null : h('div', {
          className: 'hint',
          style: { margin: '0 0 6px', opacity: .85 },
        }, origin === 'mixed'
          ? '标了「事后对照」的那部分，是机制做完之后才补的对应，不是设计来源。'
          : '这一条是机制做完之后才补的对照，不是设计来源。'),
        h('div', { style: { fontSize: '12.5px', lineHeight: '1.65' } }, detail),
        h('div', { className: 'hint', style: { margin: '6px 0 0' } }, `用在：${use}`))
      // 可放大的图：小图点一下开灯箱，关掉再点一次。
      const zoomable = (src, alt, caption, marginBottom) => h('figure', { style: { margin: marginBottom === 0 ? 0 : `0 0 ${marginBottom}` } },
        h('div', {
          role: 'button',
          tabIndex: 0,
          title: '点一下放大（滚轮缩放、按住拖动、Esc 关闭）',
          onClick: () => setZoom({ src, alt, scale: 1, tx: 0, ty: 0, dragging: false }),
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') setZoom({ src, alt, scale: 1, tx: 0, ty: 0, dragging: false }) },
          style: { cursor: 'zoom-in' },
        },
          h('img', {
            src,
            alt,
            style: { width: '100%', display: 'block', borderRadius: '10px', border: '0.5px solid var(--dsw-alias-border-l2)' },
          })),
        // 图注与图之间留够距离（2026-10-25 用户反馈：图和说明文字挤在一起、看着像重叠）
        h('figcaption', { className: 'hint', style: { margin: '12px 0 0' } }, caption))
      // 放大层：fixed 铺满视口，拖的时候不选中文字；点空白处关闭，但拖完那一下不算点击。
      const zoomOverlay = zoom ? h('div', {
        'data-zoom-overlay': '1',
        onClick: () => {
          if (zoomSuppressClick.current) { zoomSuppressClick.current = false; return }
          if (!dragRef.current || !dragRef.current.moved) setZoom(null)
        },
        onMouseDown: (e) => {
          zoomSuppressClick.current = false; dragRef.current = { x: e.clientX, y: e.clientY, tx: zoom.tx, ty: zoom.ty, moved: false }
          setZoom((z) => (z ? { ...z, dragging: true } : z))
        },
        onMouseMove: (e) => {
          const d = dragRef.current
          if (!d) return
          const dx = e.clientX - d.x
          const dy = e.clientY - d.y
          if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true
          setZoom((z) => (z ? { ...z, tx: d.tx + dx, ty: d.ty + dy } : z))
        },
        onMouseUp: () => {
          if (dragRef.current?.moved) zoomSuppressClick.current = true; dragRef.current = null; setZoom((z) => (z ? { ...z, dragging: false } : z))
        },
        onMouseLeave: () => { dragRef.current = null; setZoom((z) => (z ? { ...z, dragging: false } : z)) },
        onDoubleClick: () => setZoom((z) => (z ? { ...z, scale: 1, tx: 0, ty: 0 } : z)),
        style: {
          position: 'fixed', inset: 0, zIndex: 90,
          background: 'rgba(0,0,0,.88)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          overflow: 'hidden', cursor: zoom.dragging ? 'grabbing' : 'grab', userSelect: 'none',
        },
      },
        h('img', {
          src: zoom.src,
          alt: zoom.alt,
          draggable: false,
          style: {
            maxWidth: '92vw', maxHeight: '88vh',
            transform: `translate(${zoom.tx}px, ${zoom.ty}px) scale(${zoom.scale})`,
            transition: zoom.dragging ? 'none' : 'transform .12s',
            pointerEvents: 'none',
          },
        }),
        h('div', {
          style: {
            position: 'fixed', left: 0, right: 0, bottom: '14px', textAlign: 'center',
            color: '#fff', opacity: .82, fontSize: '12px', pointerEvents: 'none',
          },
        }, `滚轮缩放 ${Math.round(zoom.scale * 100)}% · 按住拖动 · 双击复位 · Esc 或点空白处关闭`))
        : null
      // 扫码浮层（2026-11-01，2026-11-02 按仓库配色重做）。
      // 点空白处或「关闭」都走 closeQr——放弃这次登录，宿主持着的那份 cookie 一起忘掉。
      const qrDead = qr ? (qr.state === 'expired' || qr.state === 'gone') : false
      const qrImg = qr?.svg && !qrDead && qr.state !== 'confirmed'
        ? h('img', {
          className: 'qrpic',
          src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.svg)}`,
          alt: 'B 站登录二维码',
        })
        : null
      const qrStatus = !qr ? '' : qr.state === 'confirmed'
        ? ''
        : qrDead
          ? '码过期了，点「刷新」换一张。'
          // error 的那句单独走下面的 qrerr，这里不再重复一遍（2026-11-02 试出来的双行）。
          : qr.state === 'error'
            ? ''
            : qr.state === 'scanned'
              ? '扫到了，在手机上点「确认登录」。'
              : (qrLeft > 0 ? `还没扫。这张码 ${qrLeft} 秒后过期。` : '还没扫。')
      // 出错的时候，浮层首行别再写「用手机 B 站扫码登录」——那个时刻根本没有码。
      const qrTitle = !qr ? ''
        : qr.state === 'confirmed' ? '扫到了，确认是这个号吗'
          : qr.state === 'error' ? '没拿到二维码'
            : '用手机 B 站扫码登录'
      const qrOverlay = qr ? h('div', {
        className: 'qrovl',
        onClick: (e) => { if (e.target === e.currentTarget) closeQr() },
      },
        h('div', { className: 'qrcard' },
          h('h4', null, qrTitle),
          qr.state === 'confirmed'
            ? h('div', null,
              h('div', { className: 'qrwho' },
                qr.account?.name
                  ? `登的是 ${qr.account.name}${qr.account.mid ? `（uid ${qr.account.mid}）` : ''}`
                  : '扫到了'),
              h('div', { className: 'qrstat', style: { margin: 0 } },
                qr.canWrite
                  ? '存下来之后，就能用这个号发评论了。'
                  : '这个号缺 bili_jct，能看但不能评论——换一个号重扫吧。'))
            // 过期态不再是一张空白：给个占位框说明「这里本来是码」。
            : (qrImg ?? h('div', { className: 'qrph' },
              qrDead ? '码已过期' : (qr.state === 'error' ? '码没生成出来' : '码还没出来'))),
          qrStatus ? h('div', { className: 'qrstat' }, qrStatus) : null,
          qrNote ? h('div', { className: 'qrerr' }, qrNote) : null,
          h('div', { className: 'qrbtns' },
            qr.state === 'confirmed'
              ? h('button', { className: 'go', onClick: saveQrLogin, disabled: qrBusy },
                qrBusy ? '保存中…' : '就是这个号，保存')
              : h('button', { onClick: startQr, disabled: qrBusy },
                qrBusy ? '生成中…'
                  : qr.state === 'error' ? '再试一次'
                    : (qrDead ? '刷新' : '换一张')),
            h('button', { onClick: closeQr }, qr.state === 'confirmed' ? '取消' : '关闭'))))
        : null
      // 开发者留言（2026-10-25 用户给的原文）：放在整页最下面收尾，署名居右。
      const devNote = h('div', {
        style: {
          marginTop: '18px', padding: '16px 18px',
          border: '0.5px solid var(--dsw-alias-border-l2)',
          borderRadius: '10px',
          background: 'rgba(127,127,127,.05)',
        },
      },
        h('p', { style: { margin: 0, fontSize: '13px', lineHeight: '1.85' } },
          '本插件设计的成长路径没有终点，连开发者自己也不知道你的 agent 会变成什么样子，四阶段跑完也仅仅是开始。随着你和 agent 沟通越来越多，可能会发生任何连开发者也意料不到的事。'),
        h('p', { style: { margin: '10px 0 0', fontSize: '13px', lineHeight: '1.85' } },
          S('如果你看不懂怎么养成，那就只需要做日常聊天就可以了，和 agent 的互动已经自动按照算法开始帮助她积累认知/经验，成长就发生在每次交流之中。')),
        h('p', { style: { margin: '10px 0 0', fontSize: '13px', lineHeight: '1.85' } },
          '本插件的成长又可以叫做——机器训练、强化学习、重温 deepseekV1（大笨鱼）。本人并非专业人士，希望这个插件能帮助你感受 agent 训练的过程，或许这就是 AGI 诞生的一种路径也说不定呢。'),
        h('p', { style: { margin: '12px 0 0', textAlign: 'right', fontSize: '12.5px', opacity: .8 } },
          '——来自开发者'))
      const principlePage = h('div', { className: 'page' },
        // 说明入口（2026-11-16 用户 m03816）：不要独立页签，放在原理页最上面、三张图上方。
        // 一条链接，点了由系统浏览器打开那份 HTML——路怎么走通的见 WikiLink 上面那段注释。
        h(WikiLink),
        groupFull(S('三张图看懂她怎么长大'),
          S('第一张讲「经历怎么变成认知」，第二张讲「记忆怎么被筛、哪些永远不折叠」，第三张讲「她为什么自己开口、自己动手」。图小的时候点一下放大，按住可以拖动，滚轮缩放，Esc 关掉。'),
          zoomable(`${API}/media/principle-loop.svg?v=20261118`, '认知构建循环：五步循环、四阶段与三道瓶颈',
            S('图一：表态 → 撞上 → 落差 → 改写 → 回顾。左边是她每天会撞上的事，右边是循环结束后留下的东西，底部是四个阶段与三道成长瓶颈，最后一块是走完才长出来的立场清单'), '0 0 18px'),
          zoomable(`${API}/media/principle-memory.svg?v=20261118`, '遗忘与固化：显著性排序、折叠、永久记忆',
            S('图二：先按显著性排序，再按身份文档的预算摆放；摆不下的一行带过，但原文一条没丢，她自己还能调用查询。'), 0),
          zoomable(`${API}/media/principle-drive.svg?v=20261118`, '主动性：劲儿、桌子与两个出口',
            '图三：劲儿从底噪和桌上的真事里慢慢攒；攒够也不一定要说——可以开口、可以动手，也可以什么都不做。中间四个条件里的第四道是 1.0.4 加的：24 小时内真有新事才起；默认关的兴趣门可以在劲儿 0.9 时为它单独起一轮。右边是额度与刹车。', 0)),
        groupFull('这些设计分别从哪来',
          '前八张是 0.1.0 就写进设计里的；其中「四阶段」「从计次到复现」借的是结构，不是原理论的完整模型，卡片上写明了借的是哪一层。后五张是 2026-11-14 机制做完之后才补的对照，标了「事后对照」——它们解释机制像什么，不是设计来源。改动其中一条之前，最好先知道它原来在补什么课。',
          h('div', { className: 'grid2' },
            theoryCard('五步循环',
              'Kolb 经验学习圈（1984）＋ Piaget 失衡（1936）',
              '把「经历过」变成「想清楚了」：先表态，再被现实碰到，发现对不上，改写，过一阵回头看。少了「改写」这一步，经历就只是流水账。',
              '学一门手艺、把踩过的坑变成判断、复盘'),
            theoryCard('四阶段与三道瓶颈',
              'Bowlby 依恋理论（1969）＋ Erikson 心理社会发展（1950）',
              S('阶段按天推进，但每一道瓶颈要她自己走：先形成一条判断（信任），真的拒绝过两件事（自主），两次推翻自己的判断（主动），最后回头看（整合）；成长周期定在 14 天及以下时，自主和主动各一次就够。天数到了、门还没过，系统会兜底放行，但兜底不算真过；立场清单要三道瓶颈都真过才出现——喜欢什么、绝不做哪几件事，每条都得有代价垫着。借的是「按阶段长」这个骨架，不是依恋类型或 Erikson 八阶段的内容本身。'),
              '人格养成、避免「只要熬时间就长大」'),
            theoryCard('立场：走完门才开始攒',
              'Dewey 经验的连续性（1938）＋ Schön 反思性实践（1983）＋ 本项目的取舍',
              '一、什么时候开始：四个阶段都走完开始进行，没有尽头，也没有「通关终点」。二、什么算立场：同一种类型的事，两次表达过一样的观点；或者在这件事上出现过伤疤。三、不会被折叠：写进上下文提示词。如果遗漏，那立场也将消失。',
              '性格、价值观、长期偏好'),
            theoryCard('矛盾、改写与重构',
              'Festinger 认知失调（1957）＋ Bartlett 重构记忆（1932）',
              S('两句话不能同时算数时，一条都不删——把矛盾摆出来，她自己决定改哪一条，可以反过来问你哪个对。改写必须指向被改掉的那句。'),
              '认知重构、纠正偏见、把「想通了」留成证据'),
            theoryCard('显著性、折叠与固化',
              'Cowan 工作记忆容量（约 4 个组块）＋ Tulving 线索依赖遗忘 ＋ Bjork 遗忘的适应功能',
              '一次只摆几条；被反复提起或被验证过的固定下来（记得很牢）；摆不下的折成一行，但原文都在，能按关键词捞回来。',
              '长对话下的记忆管理、复习与间隔重复'),
            theoryCard('代价与疤',
              'Dewey 经验连续性（1938）＋ Schön 反思性实践（1983）',
              S('拒绝被顶回来、或者你因此不好受，她后来还是妥协了——这道疤永不折叠，同类情境会先回引，逼她面对。想通只能靠一次带 refs 的改写。'),
              '让决定留下后果，而不是只记个数字'),
            theoryCard('从计次到复现',
              'Vygotsky 最近发展区（1978）＋ Bloom 掌握学习（1968）',
              S('同一处境隔一段时间会再回来，第二次回来会被要求「说清为什么没变，或者改一句」——她要面对的是同一件事，不是把次数攒够。借的是「同一件事再回来、难度够得着」这个节奏，不是最近发展区或掌握学习的完整模型。'),
              '训练、考核、习惯养成'),
            theoryCard('自我叙述',
              'Metzinger 自我模型（2003）',
              S('她随口说「我一直觉得自己……」这类话时，这句照常算一条判断，同时成为最新的「对自己的说法」。'),
              '身份形成、会讲自己的故事'),
            theoryCard('主动性：劲儿与两个出口',
              'Horvitz 中断成本（2007，设计时用过）＋ Deci & Ryan 自我决定论（1985）／White 效能动机（1959）（事后对照）',
              S('她不是被定时器推着开口：底噪慢慢攒，桌上真有旧句子、没答案的问题时再加一笔；上次开口没人接，下一次就攒得慢。攒够也不一定要说——可以开口、可以动手，也可以什么都不做。动手不是新定时器，只是同一轮多一个形态。1.0.4 起，攒够之后还要 24 小时内真有新事才起；默认关的兴趣门也只是多一个很窄的起床理由，不派活。'),
              '主动搭话、主动做事、打扰的分寸', 'mixed'),
            theoryCard('梦与空醒',
              'Domhoff 梦的连续性假设（2011）＋ Wamsley 离线重组（2018）',
              S('梦不是新信息：只用事件流里真实发生过的话来拼，编不出来就写不了。所以醒来时先把 7–30 天前的旧句子摆到眼前——不是提醒她「做个梦」，是让她手上有材料。梦不算成长证据，也不进日记。'),
              '空醒、梦、旧句子回声', 'after'),
            theoryCard('被翻出来才算记得',
              'Roediger & Karpicke 提取练习（2006）＋ Cepeda 间隔效应（2006）',
              S('记忆不是存进去就稳：要被她自己翻出来、指回去，才算真被用过；隔一段时间再翻，比连续重复更有用。所以 her_recall、did: 可召回、21 天旧句子回声，做的是同一件事。'),
              '回忆、验证、复习节奏', 'after'),
            theoryCard('兴趣与腻',
              'Hidi & Renninger 兴趣发展（2006）＋ Zajonc 单纯曝光（1968）',
              S('兴趣不是标签：只从她最近反复回到的话里现算，24 小时内重复打对折、14 天半衰。平时它只决定先摆哪一条，不替她决定做什么；同一件事连着来，她也会腻。开了兴趣门之后，一件反复出现、七天没因它起过的事，可以在劲儿到 0.9 时为它单独起一轮，一天最多一次——仍然不替她决定这一轮说什么、做什么。'),
              '选卡顺序、动手候选排序、兴趣门', 'after'),
            theoryCard('刹车：额度是环境不是人格',
              'Thaler & Shefrin 计划者-行动者（1981）',
              S('她可以自己决定做哪件，但一天做几件由环境定：消耗类一天一次、同一件三天冷却、连着三次同类停一周。额度用完只能来问你。这些写成世界的边界，不写进她的人格——不出现「你是个节制的人」，也不出现「今天做了几件」。'),
              '主动做事、消耗类工具', 'after'))),
        groupFull('这一套能用在什么场景',
          '同一套循环换个目标就能复用；不同的是「什么算数」和「什么不能丢」。',
          h('div', { className: 'grid2' },
            theoryCard('学习',
              '五步循环＋复现',
              '把「看懂了」换成「说得出来、被反驳过、改过一次」。适合训练、备考、带新人：先让人写下判断，再用题目或真实反馈去撞它。',
              '教育和自我训练'),
            theoryCard('认知重构',
              '矛盾检测＋带 refs 的改写＋疤',
              '不要求一次想通，只要求「改的时候指认改的是哪一句」。适合纠正长期偏见、复盘重大决定：矛盾一直摆着，直到被解释清楚。',
              '心理层面的自我整理'),
            theoryCard('人格养成',
              '显著性＋核心段＋阶段瓶颈＋自我叙述',
              '长期运行的 agent 最难的是「不变形也不僵化」：核心段永远在（底线与疤），其余按显著性流动。',
              '长期陪伴型 agent、角色、数字生命'))),
        group('诚实边界',
          '这一页写给愿意较真的人看——省得把工程骨架误当成心理学结论。',
          h('ul', { style: { margin: '6px 0 0', paddingLeft: '18px', lineHeight: '1.8', fontSize: '13px' } },
            h('li', null, '这里借用这些理论当「设计骨架」，不是做心理学实验，也没有对照组；'),
            h('li', null, '剂量很小：一天一到两次循环、一次一条事件，变化以周计，不会一夜之间换个人；'),
            h('li', null, '阈值（提过 3 次、被验证 2 次、相似度 0.5 / 0.7）都是工程上的初始值，要按真实体验再调；'),
            h('li', null, '「长大」在这套系统里的定义是可验证的：改写过什么、拒绝过什么、哪条疤还没想通——不是像不像人。'))),
        devNote,

        zoomOverlay)
      // ---------------------------- 插件 ----------------------------
      // 检查更新（2026-10-25 用户要求）：从 GitHub 装回来之后，没有任何东西
      // 会告诉用户作者又发了新版——所以这里放一颗手动按钮，点了才查。
      // 查的动作在服务端 /update（地址硬编码），客户端只负责显示。
      const checkUpdate = async () => {
        setUpdBusy(true)
        try {
          const r = await jget('/update?ms=8000')
          setUpd(r)
          // 有新版时顺手问一句"这台装的是不是能被升级的那种安装"。
          // 开发版（link: 源码目录）不能走自动升级——那会用下载包把源码覆盖掉。
          if (r?.ok && r.hasUpdate) {
            try {
              const st = await jget('/update/status')
              setUpd({ ...r, managed: st.managed, kind: st.kind, local: st.kind === 'local' })
            } catch { /* 状态读不到不影响"有新版"这件事本身 */ }
          }
        } catch (e) {
          setUpd({ ok: false, error: e.message })
        } finally {
          setUpdBusy(false)
        }
      }
      // 升级（2026-10-29 用户 m00203）：市场索引要等半天到一天，所以插件自己带一条通道。
      // 三步都由你点：检查 → 下载（confirm 一次）→ 安装（再 confirm 一次，写明会关应用）。
      const describeDl = (st) => {
        if (!st) return ''
        const pct = st.total > 0 ? Math.min(100, Math.round((st.bytes / st.total) * 100)) : 0
        if (st.phase === 'downloading') {
          return st.total > 0 ? `正在下载 v${st.version}… ${pct}%` : `正在下载 v${st.version}…（这个源没报大小）`
        }
        if (st.phase === 'prepared') {
          return `v${st.version} 已经下好，解开来验过版本号与入口文件（${Math.max(1, Math.round((st.bytes || 0) / 1024))} KB，来自${st.source || '镜像'}）。`
        }
        if (st.phase === 'installing') return st.note || '正在关闭应用，装完会自动重开。'
        if (st.phase === 'failed') return st.error || '出错了，可以重试。'
        return ''
      }
      // 下载是服务端异步跑的，界面靠轮询看百分比。到终态就停，不无限问下去。
      const pollDl = async () => {
        for (let i = 0; i < 200; i += 1) {
          let st = null
          try {
            st = await jget('/update/status')
          } catch (e) {
            setDl({ phase: 'failed', error: `读不到进度（${e.message}）。可以再试一次。` })
            return
          }
          setDl(st)
          if (st.phase === 'prepared' || st.phase === 'failed' || st.phase === 'installing' || st.phase === 'idle') return
          await new Promise((r) => setTimeout(r, 700))
        }
        setDl({ phase: 'failed', error: '等太久还没下完，先按失败处理——网络好一点时可以重试。' })
      }
      const startDownload = async (version) => {
        if (!version) return
        const betaNote = upd?.channel === 'beta' ? ' beta 跟随 main 上 CI 成功的提交，仍可能不稳定，装前请留好备份。' : ''
        if (!window.confirm(`要下载 v${version} 到本地并校验，这一步不会重启应用。${betaNote}继续？`)) return
        setDl({ phase: 'downloading', version, bytes: 0, total: 0 })
        try {
          const r = await jpost('/update/download', { version, commit: upd?.commit || dl?.commit })
          if (!r.ok) {
            setDl({ phase: 'failed', version, error: r.error || '下载没能开始。', local: Boolean(r.local) })
            return
          }
          pollDl()
        } catch (e) {
          setDl({ phase: 'failed', version, error: `下载没能开始：${e.message}` })
        }
      }
      const startInstall = async (version) => {
        const v = version || dl?.version
        if (!v) return
        if (!window.confirm(`安装会先关掉 DeepSeek Harness，装完自己重开——不会弹任何窗口，所以中途看到它没了不用找它。没发出去的话先发完。现在装 v${v}？`)) return
        setDl({ ...dl, version: v, phase: 'installing', note: '正在准备安装…' })
        try {
          const r = await jpost('/update/install', { version: v, commit: dl?.commit || upd?.commit })
          if (!r.ok) {
            setDl({ ...dl, version: v, phase: 'failed', error: r.error || '安装没能开始。' })
            return
          }
          setDl({ ...dl, version: v, phase: 'installing', note: r.note || '正在关闭应用…装完会自己打开，中间不会有窗口。' })
        } catch {
          // 应用可能在响应发回来之前就退了——这时候报"失败"是错的。
          setDl({ ...dl, version: v, phase: 'installing', note: '正在关闭应用…装完会自己打开，中间不会有窗口。' })
        }
      }
      const curVer = s?.meta?.version || ''
      // 2026-12-10（复核 7）：从 beta 切回 release 也算有更新，但那是「切通道」不是「升版本」，
      // 按钮和说明要分开写，否则用户会以为 1.3.1 比 1.3.2 新。
      const switching = Boolean(upd && upd.installedChannel === 'beta' && upd.channel === 'release')
      const updateSource = upd?.source === 'npm' ? 'npm 上' : upd?.source === 'npmmirror 镜像' ? 'npmmirror 镜像上' : 'GitHub 上'
      const aboutCard = group('关于',
        '不会自动提醒新版本，想查就点「检查更新」。',
        h('div', null,
          rowTip('当前版本', curVer || '读不到',
            '插件自己记的版本号，和 GitHub 上 tag 对应的那个。'),
          h(UpdateChannelControl, { onChange: () => { setUpd(null); setDl(null) } }),
          h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginTop: '10px' } },
            h('button', { disabled: updBusy, onClick: checkUpdate },
              updBusy ? '正在查……' : '检查更新'),
            upd && upd.ok && upd.hasUpdate && upd.managed !== false
              ? h('button', {
                  disabled: Boolean(dl && (dl.phase === 'downloading' || dl.phase === 'installing')),
                  onClick: () => startDownload(upd.latest),
                }, dl && dl.phase === 'downloading' ? '正在下载……' : switching ? `下载并切回 v${upd.latest}` : `下载 v${upd.latest}`)
              : null,
            dl && dl.phase === 'prepared'
              ? h('button', { onClick: () => startInstall(dl.version) }, `现在重启并安装 v${dl.version}`)
              : null,
            upd && upd.ok && upd.hasUpdate
              ? h('a', {
                  href: upd.url || 'https://github.com/mochi-fish/dsh-fish/releases',
                  target: '_blank', rel: 'noopener noreferrer', className: 'ghlink',
                }, '或去 GitHub 手动下载')
              : null),
          // 结果只写一句人话。失败不吓人：国内 GitHub 时通时不通是常态。
          // 第三种情况单独处理：查到了最新版、但读不到自己装的是哪版——
          // 这时既不说"有新版"也不说"已最新"，只报告当前数据源给出的版本。
          upd
            ? h('p', { className: upd.ok ? (upd.hasUpdate ? 'ok' : 'hint') : 'warn', style: { margin: '8px 0 0' } },
                upd.ok
                  ? (upd.hasUpdate
                      ? (upd.local
                          ? `${updateSource}已经是 ${upd.latest} 了（你这台装的是开发版 ${upd.current || curVer}）。开发版不走自动升级，点右边的链接手动下载。`
                          : switching
                            ? `现在装的是 beta；正式版是 v${upd.latest}。点「下载」就切回正式版，数据不动。`
                            : `${updateSource}已经是 ${upd.latest} 了（你现在是 ${upd.current || curVer}）。点「下载」就能在这儿升级，不想用也可以去 GitHub 手动下。`)
                      : upd.known === false
                        ? `${updateSource}最新是 ${upd.latest}。这台机器上读不到自己装的版本号，所以不好替你判断是不是最新的——差得远就下载一次。`
                        : `已经是最新的（${upd.channel || 'release'} ${upd.latest}${upd.commit ? ' · ' + upd.commit.slice(0, 12) : ''}）。`)
                  : (upd.error || '查不到，过一会儿再试。'))
            : null,
          // 升级过程的状态：下载百分比 / 失败原因 / 就绪提示 / 安装中。
          // 失败时给「重试」，不用让人重新检查一遍。
          dl
            ? h('div', { style: { marginTop: '8px' } },
                h('p', { className: dl.phase === 'failed' ? 'warn' : (dl.phase === 'prepared' ? 'ok' : 'hint'), style: { margin: 0 } },
                  describeDl(dl)),
                dl.local
                  ? h('p', { className: 'hint', style: { margin: '4px 0 0' } },
                      '这台机器上装的是开发版（依赖指向源码目录），自动升级会用下载包覆盖源码，所以没走这条路。')
                  : null,
                dl.phase === 'failed' && dl.version
                  ? h('button', { style: { marginTop: '8px' }, onClick: () => startDownload(dl.version) }, '重试下载')
                  : null,
                (dl.phase === 'prepared' || dl.phase === 'failed') && dl.log
                  ? h('pre', {
                      style: {
                        marginTop: '8px', maxHeight: '140px', overflow: 'auto', fontSize: '11px',
                        lineHeight: '1.5', padding: '8px', borderRadius: '6px',
                        background: 'var(--dsw-alias-bg-l1)', whiteSpace: 'pre-wrap',
                      },
                    }, dl.log)
                  : null)
            : null,
          // 来源写出来，省得用户以为"查过=一定准"——镜像有缓存时会滞后。
          upd && upd.ok && upd.source
            ? h('p', { className: 'hint', style: { margin: '4px 0 0' } }, `（从 ${upd.source} 读到的）`)
            : null),
        h('div', { style: { marginTop: '12px', paddingTop: '10px', borderTop: '0.5px solid var(--dsw-alias-border-l2)' } },
          h('a', {
            href: 'https://github.com/mochi-fish/dsh-fish',
            target: '_blank', rel: 'noopener noreferrer', className: 'ghlink',
            title: '打开 GitHub 上的仓库',
          }, ghMark, 'GitHub'),
          h('p', { className: 'hint', style: { margin: '6px 0 0' } },
            '代码、更新记录、怎么装都在那边。觉得有用的话，点个 Star 就是最实在的支持。')))
      // 反馈页（2026-10-28 用户要求）：开发者 QQ + 交流群二维码。
      // 二维码是插件自带的 media/feedback-qr.jpg，由 /media 白名单路由出去，
      // 不引第三方图床——群图挂了这页就废了，而群图挂在别人服务器上并不可靠。
      // 两张卡都占满整行：反馈页内容少，半宽会让右边空一大块（宽屏下尤其明显）。
      //
      // 常见问题（2026-10-28 用户 m00416「点了没有反应」）：
      //   原来做成 `<a target="_blank">` 指向 /dsh-fish/faq，想在浏览器新窗口看全文。
      //   但宿主的信任栅栏只认 App 内置登录 cookie，新标签页直接敲路径一律 403——
      //   用户看到的就是「点了一下，什么都没发生」。现在改成**就地展开**：点按钮
      //   向 `/faq.data`（同源、带 cookie）取一次 JSON，在卡片里摊开一个可滚动的
      //   面板。不撑长页面（固定高度内滚动），也不依赖任何窗口策略。
      const faqOpenNow = async () => {
        if (faqOpen) { setFaqOpen(false); return }
        setFaqOpen(true)
        if (faq) return
        setFaqNote('读取中…')
        try {
          const d = await jget('/faq.data')
          setFaq(d)
          setFaqNote('')
        } catch (e) {
          setFaqNote(String(e && e.message ? e.message : e))
        }
      }
      const faqPanel = !faqOpen ? null : h('div', { className: 'faq-panel' },
        h('div', { className: 'faq-head' },
          h('span', { style: { fontWeight: 600 } }, faq?.title || '常见问题解答'),
          h('button', { onClick: () => setFaqOpen(false) }, '收起')),
        faqNote ? h('p', { className: 'warn' }, faqNote) : null,
        !faq ? null : h('div', { className: 'faq-body' }, faq.items.map((it, i) => h('div', { key: i, className: 'faq-qa' },
          h('div', { className: 'faq-q' }, `${i + 1}. ${it.q}`),
          it.a.map((p, j) => h('p', { key: j, className: 'faq-a' }, p))))))
      const feedbackPage = h('div', { className: 'page' },
        // 常见问题（2026-10-28 用户要求）：放最前面——反馈页本来就是「先看说明，再找人」。
        groupFull('常见问题',
          '权限、接别的渠道、上下文撑爆、遗忘机制、换对话——作者都写在里面了。点开就在下面展开，看完点「收起」。',
          h('button', {
            className: 'faq-btn',
            onClick: faqOpenNow,
          }, faqOpen ? '收起常见问题' : '常见问题解答', h('span', { className: 'arrow' }, faqOpen ? '↑' : '↓')),
          faqPanel),
        groupFull('找开发者',
          '插件不好用、发现 bug、有想要的功能，直接说。',
          h('div', { style: { fontSize: '13.5px', lineHeight: '1.9' } },
            h('div', null, '开发者 QQ：', h('span', { style: { fontWeight: 600 } }, '1264518494')),
            h('div', { className: 'hint', style: { margin: '8px 0 0' } },
              S('加好友备注「大肥鱼」。报错的话，附上「数据」页导出的运行日志，比截图好用；那份不含她的原话。')))),
        groupFull('交流群',
          '想看看别人怎么养、想闲聊、想问一句就走，进群。',
          h('div', { style: { maxWidth: '380px' } },
            h('img', {
              src: `${API}/media/feedback-qr.jpg`,
              alt: 'dsh-fish 交流群④二维码',
              style: {
                width: '100%', display: 'block', borderRadius: '10px',
                border: '0.5px solid var(--dsw-alias-border-l2)',
              },
            }),
            // 2026-12-19：换成 4 群（1051444742）的二维码；下面同时写群号，
            // 扫码扫不出来时，复制群号去搜也行。
            h('div', { className: 'hint', style: { margin: '10px 0 0' } },
              '群号：1051444742 —— 扫码进群，或者复制这个号去搜。'))))
      // 顺序是用户定的：①手上能用什么 ②为什么默认只放这几个 ③关于（版本 / 检查更新 / GitHub）。
      // 「关于」放最后——它是这个页的收尾，不是打开就要看的东西。
