import type { EngineInterface, Register } from 'claude-code'

import { loadKept, PANE, readIfNew, redraw, TITLE, turnEnded, turnStarted } from './panel'
import { drawPanel } from './views'

const COLUMNS = 72
const openKey = (cwd: string) => 'abierto:' + cwd

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'issues',
      description: 'Abre el panel con los issues y PRs de GitHub de este repositorio',
      immediate: true,
    })
    await loadKept($)
    // Ages are drawn from the clock. This redraws them and reads nothing.
    $.clock.every(60_000, () => redraw($))
    if (e.isInteractive && (await $.store.get(openKey(await $.session.root())))) {
      void $.ui.open({ id: PANE, title: TITLE, columns: COLUMNS }).then(() => readIfNew($))
    }
    return next(e)
  })

  on('command.run', { command: 'issues' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: TITLE, columns: COLUMNS, focus: true })
    if (!opened.isPlaced) return { text: 'El panel necesita una sesión interactiva de Claude Code para dibujarse.' }
    await $.store.set(openKey(await $.session.root()), true)
    void readIfNew($)
    return {}
  })

  // The panel comes back in this folder's next session, until the person closes it.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    if (e.origin.kind === 'person') await $.store.delete(openKey(await $.session.root()))
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) turnStarted($, e.turnId, e.text)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) turnEnded($, e.turnId, e.reason === 'answer')
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => drawPanel($ as EngineInterface, e))
}
