    function UpdateChannelControl({ onChange }) {
      const [channel, setChannel] = useState('release')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      useEffect(() => { jget('/update/channel').then(value => setChannel(value.channel)).catch(value => setError(value.message)) }, [])
      return h('div', null,
        h('label', { className: 'fld' }, h('span', { className: 'fl flabel' }, S('更新通道')), h('select', { value: channel, disabled: busy, onChange: async event => {
          setBusy(true)
          try { const value = await jpost('/update/channel', { channel: event.target.value }); setChannel(value.channel); setError(''); onChange?.() }
          catch (value) { setError(value.message) }
          finally { setBusy(false) }
        } }, h('option', { value: 'release' }, 'release'), h('option', { value: 'beta' }, 'beta'))),
        error ? h('p', { role: 'alert' }, error) : null)
    }

    // GitHub 商标小图（官方 mark 的官方路径，16×16 视觉尺寸）。
    // 为什么内联而不是引外链：设置页不该为了一个图标去等网络，
    // 而且插件里引远程图 = 用户一打开设置就往外发请求。
    const ghMark = h('svg', {
      width: '16', height: '16', viewBox: '0 0 16 16', 'aria-hidden': 'true',
      style: { marginRight: '6px', verticalAlign: '-3px', flex: '0 0 auto' },
    },
      h('path', {
        fill: 'currentColor',
        d: 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z',
      }))
