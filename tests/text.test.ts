import { expect, test } from 'claude-code/testing'

import { ago, brief, clean, fitTables, gist, readable } from '../hooks/text'

const NOW = Date.parse('2026-06-15T12:00:00Z')

test('ages read naturally', () => {
  expect(ago('2026-06-15T11:59:50Z', NOW)).toBe('hace un momento')
  expect(ago('2026-06-15T09:00:00Z', NOW)).toBe('hace 3 h')
  expect(ago('2026-06-14T12:00:00Z', NOW)).toBe('ayer')
  expect(ago('2026-06-10T12:00:00Z', NOW)).toBe('hace 5 días')
  expect(ago('2025-01-10T12:00:00Z', NOW)).toBe('el 10 ene 2025')
  expect(brief('2026-06-10T12:00:00Z', NOW)).toBe('5d')
})

test('control characters never reach a drawing', () => {
  expect(clean('a\x1b[31mb\r\n\tc')).toBe('a[31mb\n\tc')
})

test('the summary line skips headings, boxes and markup', () => {
  expect(gist('## Resumen\n- [x] Revisado\n<!-- nota -->\nFalla **al** [abrir](https://a.b)')).toBe('Falla al abrir')
})

test('HTML becomes Markdown, and code stays as written', () => {
  expect(readable('<details><summary>Más</summary>texto<br>aquí</details>')).toBe('**Más**\n\ntexto\naquí')
  expect(readable('<img alt="foto" src="https://a.b/c.png">')).toBe('[foto](https://a.b/c.png)')
  expect(readable('> [!WARNING]\n> ojo')).toContain('**Atención**')
  expect(readable('usa \x60<div>\x60')).toBe('usa \x60<div>\x60')
})

test('a table wider than the room becomes a list', () => {
  const table = '| Archivo | Cambio |\n| --- | --- |\n| a.ts | algo largo |'
  expect(fitTables(table, 80)).toBe(table)
  expect(fitTables(table, 12)).toBe('- **a.ts** · Cambio: algo largo')
})
