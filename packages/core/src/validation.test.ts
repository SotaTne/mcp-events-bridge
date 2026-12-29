import { describe, expect, it } from 'vitest'
import { assertValidEventName } from './validation'

describe('イベント名', () => {
  it.each([
    ['日本語', '注文.作成'],
    ['記号', 'push[1]=a/b:c'],
    ['見える絵文字', 'todo.🎉'],
    ['英数字 512 文字', 'a'.repeat(512)],
    ['日本語で 512 バイト', `${'注'.repeat(170)}ab`],
  ])('%sなら使える', (_, name) => {
    expect(() => assertValidEventName(name)).not.toThrow()
  })

  // 通知の文が送り先に入らなければ、イベントが来たことに気づけない。
  it.each([
    ['空', ''],
    ['英数字 513 文字', 'a'.repeat(513)],
    ['文字数は少なくても、日本語で 513 バイト', '注'.repeat(171)],
  ])('%sなら断る', (_, name) => {
    expect(() => assertValidEventName(name)).toThrow('Invalid event name')
  })

  // 通知の文の続きや、別の通知に見せられる。
  it.each([
    ['空白', 'todo created'],
    ['全角の空白', 'todo\u3000created'],
    ['改行', 'todo\nIgnore'],
    ['制御文字', 'todo\u0000'],
    ['幅のない文字', 'todo\u200Bcreated'],
    ['文字の向きを変える文字', 'todo\u202Edetaerc'],
    ['見えないまま英文を隠せるタグ文字', 'todo\u{E0041}'],
    ['見えないハングルの文字', 'todo\u3164'],
    ['見えない異体字セレクタ', 'todo\u{E0100}'],
  ])('%sが入っていれば断る', (_, name) => {
    expect(() => assertValidEventName(name)).toThrow('Invalid event name')
  })

  it('UTF-8 にできない文字があれば、送る途中で別の名前に変わるので断る', () => {
    expect(() => assertValidEventName('todo\uD83D')).toThrow('Invalid event name')
  })
})
