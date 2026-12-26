import type { EngineInterface, RenderSurface } from 'claude-code'

import { findRepo, readDetail, readList, searchRepo, Trouble } from './github'
import type { Detail, FileChange, Item, Repo } from './github'
import { request } from './text'

export const PANE = 'terralink-claude'
export const TITLE = 'Issues y PRs'

export type Tab = 'diff' | 'talk'
export type Reading = { detail?: Detail; trouble?: Trouble; isReading: boolean }

/** Where an item sent to Claude stands in this session. */
export type Ask = { state: 'sent' | 'working' | 'done' | 'stopped' | 'failed'; text: string; turnId?: string; reason?: string }

const SEEN_KEPT = 500

/** What the panel shows. It lives as long as the session; only "kept" is stored. */
export const panel = {
  cwd: '',
  repo: undefined as Repo | undefined,
  items: [] as Item[],
  isPartial: false,
  readAt: '',
  isReading: false,
  trouble: undefined as Trouble | undefined,

  words: '',
  searches: 0,
  found: undefined as { words: string; items: Item[]; trouble?: Trouble } | undefined,
  isSearching: false,

  current: undefined as Item | undefined,
  tab: 'talk' as Tab,
  readings: new Map<string, Reading>(),
  folds: new Map<string, boolean>(),

  armed: '',
  asks: new Map<string, Ask>(),
  notice: '',

  kept: { groups: {} as Record<string, boolean>, seen: [] as string[] },
}

export function redraw($: EngineInterface) {
  $.ui.invalidate('ui.render')
}

const troubleOf = (error: unknown) =>
  error instanceof Trouble
    ? error
    : new Trouble('No se pudo leer GitHub', error instanceof Error ? error.message.slice(0, 200) : String(error))

export async function loadKept($: EngineInterface) {
  const saved = (await $.store.get('vista')) as Partial<typeof panel.kept> | undefined
  panel.kept = { groups: saved?.groups ?? {}, seen: saved?.seen ?? [] }
}

function keep($: EngineInterface) {
  redraw($)
  // A view preference: losing one write to another session is fine.
  return $.store.set('vista', panel.kept).catch(() => undefined)
}

/** Reads GitHub on the first open, or when the session moved to another folder. */
export async function readIfNew($: EngineInterface) {
  const cwd = await $.session.root()
  if (cwd !== panel.cwd || !panel.readAt) await refresh($)
}

/** The one read of the list: the first open and the "Actualizar" button. */
export async function refresh($: EngineInterface) {
  if (panel.isReading) return
  panel.isReading = true
  redraw($)
  try {
    const cwd = await $.session.root()
    if (cwd !== panel.cwd) {
      Object.assign(panel, { cwd, repo: undefined, items: [], readAt: '', current: undefined, words: '', armed: '' })
      panel.asks.clear()
    }
    const repo = await findRepo($, cwd)
    const list = await readList($, cwd, repo)
    Object.assign(panel, { repo, ...list, trouble: undefined, found: undefined })
    panel.readAt = new Date().toISOString()
    for (const [key, ask] of panel.asks) if (ask.state === 'done') panel.asks.delete(key)
    for (const key of panel.readings.keys()) if (key !== panel.current?.key) panel.readings.delete(key)
    panel.current &&= panel.items.find(item => item.key === panel.current?.key) ?? panel.current
  } catch (error) {
    panel.trouble = troubleOf(error)
  } finally {
    panel.isReading = false
    redraw($)
  }
  if (panel.current && !panel.trouble) await readCurrent($, panel.current)
}

export async function readCurrent($: EngineInterface, item: Item) {
  const { cwd, repo } = panel
  if (!repo || panel.readings.get(item.key)?.isReading) return
  panel.readings.set(item.key, { ...panel.readings.get(item.key), trouble: undefined, isReading: true })
  redraw($)
  try {
    const detail = await readDetail($, cwd, repo, item)
    panel.readings.set(item.key, { detail, isReading: false })
  } catch (error) {
    panel.readings.set(item.key, { trouble: troubleOf(error), isReading: false })
  }
  redraw($)
}

/** Enter in the search field: filters the list and, where it is not the whole repository, asks GitHub. */
export async function searchAll($: EngineInterface, value: string) {
  panel.words = value
  panel.searches++
  redraw($)
  const { cwd, repo } = panel
  const words = panel.words.trim()
  if (!repo || !words || !panel.isPartial || panel.isSearching) return
  panel.isSearching = true
  redraw($)
  try {
    panel.found = { words, items: await searchRepo($, cwd, repo, words) }
  } catch (error) {
    panel.found = { words, items: [], trouble: troubleOf(error) }
  }
  panel.isSearching = false
  redraw($)
}

export async function show($: EngineInterface, item: Item) {
  Object.assign(panel, { current: item, tab: item.kind === 'pr' ? 'diff' : 'talk', armed: '', notice: '' })
  redraw($)
  void $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
  if (!panel.readings.get(item.key)?.detail) await readCurrent($, item)
}

export function showTab($: EngineInterface, tab: Tab) {
  panel.tab = tab
  redraw($)
  void $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
}

export function back($: EngineInterface) {
  const key = panel.current?.key
  Object.assign(panel, { current: undefined, armed: '', notice: '' })
  redraw($)
  if (key) void $.ui.scroll({ in: PANE, to: { key: 'item-' + key }, block: 'center' }).catch(() => undefined)
}

export function toggleGroup($: EngineInterface, name: string, isOpen: boolean) {
  panel.kept.groups = { ...panel.kept.groups, [name]: !isOpen }
  return keep($)
}

/** Names one version of a file's change: a new push makes it unseen again. */
export const changeKey = (item: Item, file: FileChange) =>
  [panel.repo?.name, item.number, file.path, file.add, file.del, file.patch.length].join(':')

export function toggleFile($: EngineInterface, key: string, isOpen: boolean) {
  panel.folds.set(key, !isOpen)
  redraw($)
}

export function toggleSeen($: EngineInterface, key: string) {
  const wasSeen = panel.kept.seen.includes(key)
  const others = panel.kept.seen.filter(each => each !== key)
  panel.kept.seen = wasSeen ? others : [...others, key].slice(-SEEN_KEPT)
  panel.folds.set(key, wasSeen)
  return keep($)
}

export function arm($: EngineInterface, key: string) {
  panel.armed = key
  panel.notice = ''
  redraw($)
}

/** Submits the item to this session, as the person's own prompt. Called from their press. */
export async function send($: EngineInterface, item: Item) {
  if (!panel.repo) return
  const ask: Ask = { state: 'sent', text: request(panel.repo.name, item) }
  panel.armed = ''
  panel.asks.set(item.key, ask)
  redraw($)
  try {
    const entered = await $.prompt.submit({
      text: ask.text,
      asUser: true,
      consent: 'Pulsó Confirmar en el panel Issues y PRs',
    })
    if (entered.drop !== undefined) Object.assign(ask, { state: 'failed', reason: entered.drop })
  } catch (error) {
    Object.assign(ask, { state: 'failed', reason: error instanceof Error ? error.message : String(error) })
  }
  redraw($)
}

export async function copy($: EngineInterface, item: Item, surface: RenderSurface) {
  if (!panel.repo) return
  const done = await $.ui.copy({ text: request(panel.repo.name, item), surface })
  panel.notice = done.isCopied ? 'Encargo copiado. Pégalo en el chat.' : 'No se pudo copiar el encargo.'
  redraw($)
}

/** Follows the turns of what was sent, by the text each one starts with. */
export function turnStarted($: EngineInterface, turnId: string, text: string) {
  const ask = [...panel.asks.values()].find(each => each.state === 'sent' && text.includes(each.text))
  if (!ask) return
  Object.assign(ask, { state: 'working', turnId })
  redraw($)
}

export function turnEnded($: EngineInterface, turnId: string, isAnswer: boolean) {
  const ask = [...panel.asks.values()].find(each => each.state === 'working' && each.turnId === turnId)
  if (!ask) return
  ask.state = isAnswer ? 'done' : 'stopped'
  redraw($)
}
