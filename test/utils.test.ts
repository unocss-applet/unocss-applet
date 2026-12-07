import { encodeAppletChar, encodeNonSpaceLatin, UNSUPPORTED_CHARS } from '@unocss-applet/shared'
import { expect, it } from 'vitest'

it('非法字符的编码各不相同', () => {
  const aliases = UNSUPPORTED_CHARS.map(encodeAppletChar)
  expect(new Set(aliases).size).toBe(UNSUPPORTED_CHARS.length)
  expect(aliases.every(alias => /^_[a-z]+_$/.test(alias))).toBe(true)
  expect(encodeAppletChar('/')).toBe('_slash_')
  expect(encodeAppletChar('.')).toBe('_dot_')
  expect(encodeAppletChar('~')).toBe('_tilde_')
  expect(encodeAppletChar('。')).toBe('_unicodedaac_')
  expect(encodeAppletChar('😀')).toBe('_unicodebpgaa_')
})

it('encodeNonSpaceLatin', () => {
  expect(encodeNonSpaceLatin('Hello, thank you, goodbye'))
    .toMatchInlineSnapshot(`"Hello, thank you, goodbye"`)
  expect(encodeNonSpaceLatin('你好，谢谢，再见'))
    .toMatchInlineSnapshot(`"20320z22909z65292z35874z35874z65292z20877z35265"`)
  expect(encodeNonSpaceLatin('こんにちは、ありがとう、さようなら'))
    .toMatchInlineSnapshot(`"12371z12435z12395z12385z12399z12289z12354z12426z12364z12392z12358z12289z12373z12424z12358z12394z12425"`)
  expect(encodeNonSpaceLatin('안녕하세요、감사합니다、안녕히 가세요'))
    .toMatchInlineSnapshot(`"50504z45397z54616z49464z50836z12289z44048z49324z54633z45768z45796z12289z50504z45397z55176 44032z49464z50836"`)
  expect(encodeNonSpaceLatin('Lorem ipsum dolor sit amet, consectetur adipiscing elit.'))
    .toMatchInlineSnapshot('"Lorem ipsum dolor sit amet, consectetur adipiscing elit."')
  expect(encodeNonSpaceLatin('Здравствуйте、Спасибо、До свидания'))
    .toMatchInlineSnapshot(`"1047z1076z1088z1072z1074z1089z1090z1074z1091z1081z1090z1077z12289z1057z1087z1072z1089z1080z1073z1086z12289z1044z1086 1089z1074z1080z1076z1072z1085z1080z1103"`)
})

it('encodeNonSpaceLatin 用 z 分隔每个码点', () => {
  expect(encodeNonSpaceLatin('é😀')).toBe('233z128512')
  expect(encodeNonSpaceLatin(String.fromCharCode(2331, 28512))).toBe('2331z28512')
})
