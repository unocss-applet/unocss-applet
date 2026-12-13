import { presetApplet } from '@unocss-applet/preset-applet'
import { createGenerator } from '@unocss/core'
import { presetIcons } from '@unocss/preset-icons'
import { expect, it } from 'vitest'

it.each(['wind3', 'wind4'] as const)('%s 还原遮罩和背景图的 SVG URL 编码', async (preset) => {
  const uno = await createGenerator({
    presets: [
      presetIcons({
        collections: {
          custom: { test: '<svg viewBox="0 0 24 24"><path fill="#123456" d="M0 0h24v24z"/></svg>' },
        },
        processor(css, { mode }) {
          // 锁文件仍用 3.1.7，在这里复现 3.1.8 为 SVG 内容新增的编码。
          const property = mode === 'mask'
            ? '--un-icon'
            : 'background'
          css[property] = String(css[property]).replace(/(data:image\/svg\+xml;utf8,)([^"]+)/, (_, prefix, svg) =>
            prefix + svg.replaceAll(':', '%3A').replaceAll('/', '%2F'))
        },
      }),
      presetApplet({ preset }),
    ],
  })

  const url = 'url("data:image/svg+xml;utf8,%3Csvg'
  const namespace = 'xmlns=\'http://www.w3.org/2000/svg\''
  const mask = await uno.generate(new Set(['i-custom-test?mask']), { preflights: false })
  expect(mask.css).toContain(`--un-icon:${url}`)
  expect(mask.css).toContain(namespace)
  expect(mask.css).toContain('mask:var(--un-icon) no-repeat')

  const background = await uno.generate(new Set(['i-custom-test?bg']), { preflights: false })
  expect(background.css).toContain(`background:${url}`)
  expect(background.css).toContain(namespace)
  expect(background.css).toContain('fill=\'%23123456\' d=\'M0 0h24v24z\'/%3E%3C/svg%3E')
})

it('只还原 UTF-8 SVG URL 内的冒号和斜杠', async () => {
  const externalUrl = 'url("https://example.com/%3A%2F.svg")'
  const base64Url = 'url("data:image/svg+xml;base64,PHN2Zy8+PCEtLSA%2FPz8gLS0+")'
  const svg = '%3Csvg%3E%3Ctext%3E%3a%2f%252F%23%3C%2ftext%3E%3C%2fsvg%3E'
  const restored = '%3Csvg%3E%3Ctext%3E:/%252F%23%3C/text%3E%3C/svg%3E'
  const uno = await createGenerator({
    presets: [
      presetApplet(),
    ],
    rules: [
      [
        'images',
        { 'background-image': `${externalUrl}, url("data:image/svg+xml;utf8,${svg}"), ${base64Url}` },
      ],
    ],
  })

  const { css } = await uno.generate('images', { preflights: false })
  expect(css).toContain(`${externalUrl}, url("data:image/svg+xml;utf8,${restored}"), ${base64Url}`)
})
