/**
 * 跑分期间不许连外网：量的是插件自己，也不能让谁的网络快慢混进来。
 *
 * 所有出网（fetch、http、tls）最后都走 Socket.connect，在这一处只放行本机；
 * 想连外面的记进 refused，跑完由调用方当失败报。
 */
import net from 'node:net'

const refused = new Set()

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function guarded(...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof o === 'object' ? (o?.path ? 'localhost' : o?.host ?? 'localhost') : typeof args[1] === 'string' ? args[1] : 'localhost'
  if (['127.0.0.1', '::1', 'localhost'].includes(host)) return connect.apply(this, args)
  refused.add(host)
  process.nextTick(() => this.destroy(new Error(`跑分不许连外网：${host}`)))
  return this
}

export function assertOffline() {
  if (refused.size) throw new Error(`跑分途中有代码想连外网：${[...refused].join('、')}`)
}
