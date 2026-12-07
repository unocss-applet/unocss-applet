import type { ResolvedConfig, UnocssPluginContext } from '@unocss/core'
import { transformerApplet } from '@unocss-applet/preset-applet'
import { encodeUvueSelector, isValidUvueParent, isValidUvueSelector, presetUvue } from '@unocss-applet/preset-uvue'
import { encodeAppletChar } from '@unocss-applet/shared'
import { transformerHover } from '@unocss-applet/transformer-hover'
import { createGenerator } from '@unocss/core'
import MagicString from 'magic-string'
import { describe, expect, it } from 'vitest'
import { presetExtras, targets, targets2, targetsWithThemes } from './assets/preset-wind3-targets'

// 测试只读 `uno` 和 `tokens` 两个字段；其余字段由真实构建插件提供。
function pluginContext(uno: UnocssPluginContext['uno']): UnocssPluginContext {
  return {
    uno,
    tokens: new Set<string>(),
  } as unknown as UnocssPluginContext
}

const supportedTokens = [
  'p-4',
  'mt-2',
  'text-red-500',
  'bg-red-500',
  'bg-red-500/50',
  'dark:text-white',
  'ring-2',
  'shadow-md',
  'w-1/2',
  'flex',
  'items-center',
  'border',
  'rounded-lg',
  'text-[#123456]',
  'bg-[url(https://x/y.svg)]',
]

const droppedTokens = [
  'space-x-4',
  'divide-x',
  'group-hover:p-2',
  'peer-checked:bg-red-500',
  '*:p-2',
  'hover:p-2',
  'first:p-2',
  'aria-checked:bg-red-500',
  'sm:p-2',
  '[&>view]:p-2',
  'dark:group-hover:p-2',
]

// 取每条规则的选择器头。`@media` 头跳过；声明块里的 `{` 不会出现。
function ruleSelectors(css: string): string[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const selectors: string[] = []
  const atRules: string[] = []
  let start = 0
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '{') {
      const head = source.slice(start, i).trim()
      const insideKeyframes = atRules.some(rule => rule.startsWith('@keyframes'))
      if (head && !head.startsWith('@') && !insideKeyframes)
        selectors.push(head)
      atRules.push(head.startsWith('@')
        ? head
        : '')
      start = i + 1
    }
    else if (source[i] === '}') {
      atRules.pop()
      start = i + 1
    }
  }
  return selectors
}

const ENCODED_SELECTOR_PART = /^(?:page|(?:\.[\w-]+)+)$/

describe('preset-uvue', () => {
  it('keeps only App-safe selectors', async () => {
    const uno = await createGenerator({
      presets: [
        presetUvue({ warnUnsupported: false }),
      ],
    })

    const { css } = await uno.generate(
      [
        ...supportedTokens,
        ...droppedTokens,
      ].join(' '),
      { preflights: true },
    )

    await expect(css).toMatchFileSnapshot('./assets/output/preset-uvue-targets.css')

    for (const selector of ruleSelectors(css)) {
      for (const part of selector.split(',')) {
        expect(part.trim()).toMatch(ENCODED_SELECTOR_PART)
      }
    }

    expect(css).toContain('page{')
    expect(css).not.toContain('*,::before')
    expect(css).not.toContain('@supports')
    expect(css).not.toContain('@container')
    expect(css).not.toContain('@property')
    expect(css).not.toContain('@starting-style')
    expect(css).toMatch(/^@media \(prefers-color-scheme: dark\)\{/m)
    expect(css).toContain('.dark_colon_text-white')
    // rem 必须全部转成 px；rpx/px 之外的单位在 App 不支持。
    expect(css).not.toMatch(/\b\d+(?:\.\d+)?rem\b/)
    // App 不解析颜色函数里的 CSS 变量；透明度已在同一 util 内内联。
    expect(css).not.toMatch(/var\(--un-[\w-]+-opacity/)
    expect(css).not.toMatch(/\brgba?\(\s*[\d.]+%?\s+/)
    expect(css).toContain('rgba(239, 68, 68, 1)')
    expect(css).toContain('rgba(239, 68, 68, 0.5)')

    for (const token of droppedTokens)
      expect(css).not.toContain(token)
  })

  it('drops class-strategy dark selectors', async () => {
    const uno = await createGenerator({
      presets: [
        presetUvue({ dark: 'class', warnUnsupported: false }),
      ],
    })
    const { css } = await uno.generate('dark:text-white', { preflights: false })
    expect(css).toBe('')
  })

  it('never emits an App-invalid selector for the wind3 target set', async () => {
    const uno = await createGenerator({
      presets: [
        presetUvue({ warnUnsupported: false }),
      ],
    })
    const { css } = await uno.generate(
      [
        ...targets,
        ...targets2,
        ...targetsWithThemes,
        ...presetExtras,
      ].join(' '),
      { preflights: false },
    )

    for (const selector of ruleSelectors(css)) {
      for (const part of selector.split(','))
        expect(part.trim()).toMatch(ENCODED_SELECTOR_PART)
    }
    for (const media of css.matchAll(/@media[^{]*/g))
      expect(media[0].trim()).toMatch(/^@media \(prefers-color-scheme: (?:dark|light)\)$/)
    expect(css).not.toMatch(/@supports|@container|@property|@starting-style/)
  })

  it('encodes class names in .uvue files with the strict charset', async () => {
    const uno = await createGenerator({
      presets: [
        presetUvue({ warnUnsupported: false }),
      ],
    })
    const transformer = transformerApplet({ strict: true })
    const code = '<view class="p-2.5 bg-[#fff]" hover-class="p-2.5" />'
    const s = new MagicString(code)

    await transformer.transform(s, 'foo.uvue', pluginContext(uno))

    expect(s.toString()).toBe('<view class="p-2_dot_5 bg-_lbracket__hash_fff_rbracket_" hover-class="p-2_dot_5" />')
  })

  it('registers hover and applet transformers in the right order', () => {
    const preset = presetUvue({ warnUnsupported: false })
    const config = { transformers: [] } as unknown as ResolvedConfig
    preset.configResolved?.(config)
    expect(config.transformers?.map(transformer => transformer.name)).toEqual([
      'transformer-hover',
      'transformer-applet',
    ])
  })

  it('leaves UTS scripts and .uts files untouched', async () => {
    const uno = await createGenerator({
      presets: [
        presetUvue({ warnUnsupported: false }),
      ],
    })
    const transformer = transformerApplet({ strict: true })
    const uvue = '<template><view class="p-2.5" /></template><script lang="uts">const x = \'p-2.5\'</script>'
    const s = new MagicString(uvue)
    await transformer.transform(s, 'foo.uvue', pluginContext(uno))

    expect(s.toString()).toContain('class="p-2_dot_5"')
    expect(s.toString()).toContain('const x = \'p-2.5\'')

    const uts = new MagicString('const x = \'p-2.5\'')
    await transformer.transform(uts, 'foo.uts?foo', pluginContext(uno))
    expect(uts.toString()).toBe('const x = \'p-2.5\'')
  })

  it('does not rewrite UTS script strings in hover', async () => {
    const uno = await createGenerator({
      presets: [
        presetUvue({ warnUnsupported: false }),
      ],
    })
    const source = '<script lang="uts">const html = \'<view class="hover:bg-red">\'</script>'
    const s = new MagicString(source)
    await transformerHover({ strict: true }).transform(s, 'foo.uvue', pluginContext(uno))

    expect(s.toString()).toBe(source)
  })

  it('uses strict hover aliases', async () => {
    const uno = await createGenerator({
      presets: [
        presetUvue({ warnUnsupported: false }),
      ],
    })
    const s = new MagicString('<view class="hover:bg-[url(foo~bar)]" />')
    await transformerHover({ strict: true }).transform(s, 'foo.uvue', pluginContext(uno))

    expect(s.toString()).toContain('foo_tilde_bar')
    expect(s.toString()).not.toContain('~')
  })

  it('end-to-end: transformed .uvue source produces matching CSS', async () => {
    const preset = presetUvue({ warnUnsupported: false })
    const config = { transformers: [] } as unknown as ResolvedConfig
    preset.configResolved?.(config)
    const uno = await createGenerator({
      presets: [preset],
    })
    const s = new MagicString('<view class="hover:bg-red/50 p-2.5" />')

    for (const transformer of config.transformers ?? []) {
      await transformer.transform(s, 'foo.uvue', pluginContext(uno))
    }

    const source = s.toString()
    expect(source).toBe('<view class="p-2_dot_5" hover-class="bg-red_slash_50"/>')

    const { css } = await uno.generate(source, { preflights: false })
    expect(css).toContain('.p-2_dot_5')
    expect(css).toContain('.bg-red_slash_50')
    expect(css).not.toContain(':hover')
  })
})

describe('uvue selector helpers', () => {
  it('accepts only class, compound, group and page selectors', () => {
    expect(isValidUvueSelector('.a')).toBe(true)
    expect(isValidUvueSelector('.a.b')).toBe(true)
    expect(isValidUvueSelector('.a, .b')).toBe(true)
    expect(isValidUvueSelector('page')).toBe(true)

    expect(isValidUvueSelector('*')).toBe(false)
    expect(isValidUvueSelector('.a:hover')).toBe(false)
    expect(isValidUvueSelector('.a > .b')).toBe(false)
    expect(isValidUvueSelector('.a .b')).toBe(false)
    expect(isValidUvueSelector('.a[data-x]')).toBe(false)
    expect(isValidUvueSelector('#id')).toBe(false)
  })

  it('accepts only prefers-color-scheme media queries as parent', () => {
    expect(isValidUvueParent(undefined)).toBe(true)
    expect(isValidUvueParent('@media (prefers-color-scheme: dark)')).toBe(true)
    expect(isValidUvueParent('@media (prefers-color-scheme: light)')).toBe(true)

    expect(isValidUvueParent('@media (min-width: 640px)')).toBe(false)
    expect(isValidUvueParent('@supports (display: grid)')).toBe(false)
    expect(isValidUvueParent('.dark')).toBe(false)
  })

  it('encodes escaped and non-ASCII class characters', () => {
    expect(encodeUvueSelector('.p-2\\.5')).toBe('.p-2_dot_5')
    expect(encodeUvueSelector('.a\\:b')).toBe('.a_colon_b')
    expect(encodeUvueSelector('.bg-红色')).toBe(`.bg-${[...'红色'].map(encodeAppletChar).join('')}`)
    expect(encodeUvueSelector('.a, .b')).toBe('.a,.b')
    expect(encodeUvueSelector('page,.a')).toBe('page,.a')
  })
})
