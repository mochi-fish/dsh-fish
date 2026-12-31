/**
 * 测试里连着改同一个文件时，保证每一次改动从外面都认得出来（2026-12-30）。
 *
 * `store` 拿文件的编号、大小、改动时间认「盘上还是不是那一份」。文件系统的钟一格最粗有十几
 * 毫秒（Windows），测试一毫秒就能改两次：两次改动落在同一格、大小又一样，这几样就全一样，
 * 谁也分不出来。真机上没人这么改文件；测试里碰上了，就把改动时间往后拨到没用过的一格。
 */
import { statSync, utimesSync } from 'node:fs'

/** 一个文件一份；每改一次调一次。 @returns {(file: string) => void} */
export function freshStamps() {
  const seen = new Set()
  const stampOf = (st) => `${st.ino}:${st.mtimeMs}:${st.size}`
  return (file) => {
    let st = statSync(file)
    let at = st.mtimeMs
    while (seen.has(stampOf(st))) {
      at += 100
      utimesSync(file, at / 1000, at / 1000)
      st = statSync(file)
    }
    seen.add(stampOf(st))
  }
}
