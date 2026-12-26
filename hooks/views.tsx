import type { Elements, EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { Detail, FileChange, Item, Look, Note, Trouble } from './github'
import {
  arm, back, changeKey, copy, panel, readCurrent, redraw, refresh, searchAll, send, show, showTab,
  toggleFile, toggleGroup, toggleSeen,
} from './panel'
import type { Ask } from './panel'
import { ago, brief, fitTables, gist, plural, readable } from './text'

type PaneInput = RenderInput<'Pane'>

/** What every view needs: the elements to draw with, and the room. */
type Kit = {
  ui: Elements['terminal']
  isTerminal: boolean
  /** Cells across the body. */
  columns: number
  hasInput: boolean
  /** Whether the header and the footer can stay put while the middle scrolls. */
  isPinned: boolean
}

// The engine draws the first 100,000 characters of a tree; these leave room.
const TALK_BUDGET = 70_000
const DIFF_BUDGET = 80_000
const LONG_PATCH = 12_000

const LOOKS: Record<Look, { color: string; word: string }> = {
  open: { color: 'success', word: 'Abierto' },
  draft: { color: 'inactive', word: 'Borrador' },
  merged: { color: 'merged', word: 'Fusionado' },
  closed: { color: 'inactive', word: 'Cerrado' },
  discarded: { color: 'inactive', word: 'Descartado' },
}

const icon = (kind: Item['kind'], look: Look) => (kind === 'pr' ? '⎇' : look === 'open' ? '◉' : '✓')
const isBusy = (ask?: Ask) => ask?.state === 'sent' || ask?.state === 'working'

export function drawPanel($: EngineInterface, e: PaneInput): RenderElement {
  const isTerminal = e.surface === 'terminal'
  const kit: Kit = {
    ui: $.ui.resolve(e) as Elements['terminal'],
    isTerminal,
    columns: e.props.bodyColumns - 2,
    hasInput: e.surface !== 'mobile',
    isPinned: isTerminal && e.props.scroll.bodyRows >= 18,
  }
  if (e.props.placement === 'widget') return drawGlance(kit)
  if (panel.current) return drawDetail($, kit, panel.current)
  return drawList($, kit)
}

/** Header, scrolling middle and footer. Off the terminal the footer goes up, where it stays in reach. */
function frame(kit: Kit, top: RenderElement, middle: RenderElement, foot: RenderElement | false) {
  const { Box } = kit.ui
  if (!kit.isTerminal)
    return (
      <Box flexDirection="column" gap="sm">
        {top}
        {foot}
        {middle}
      </Box>
    )
  return (
    <Box flexDirection="column">
      <Box flexDirection="column" paddingRight={2}>{top}</Box>
      {kit.isPinned ? (
        <Box flexDirection="column" overflowY="scroll" paddingRight={2}>
          {middle}
        </Box>
      ) : (
        middle
      )}
      {foot && <Box flexDirection="column" paddingRight={2}>{foot}</Box>}
    </Box>
  )
}

function drawGlance({ ui }: Kit) {
  const { Box, Text } = ui
  const open = panel.items.filter(item => item.isOpen)
  const prs = open.filter(item => item.kind === 'pr').length
  return (
    <Box flexDirection="column">
      <Text weight="semibold">{panel.repo?.name.split('/')[1] ?? 'Issues y PRs'}</Text>
      <Text dimColor>
        {panel.trouble?.title ?? plural(prs, 'PR abierto', 'PRs abiertos') + ' · ' + plural(open.length - prs, 'issue abierto', 'issues abiertos')}
      </Text>
    </Box>
  )
}

/* The list */

function drawList($: EngineInterface, kit: Kit) {
  const { ui } = kit
  const { Box, Text, Input, Link } = ui
  const { repo, trouble } = panel
  if (!repo) return frame(kit, <Text>{' '}</Text>, trouble ? drawTrouble(kit, trouble) : <Text dimColor>Leyendo GitHub…</Text>, drawFoot($, kit))

  const top = (
    <Box columnGap={2} marginBottom={kit.isTerminal ? 1 : 0}>
      <Box flexGrow={1} flexShrink={1}>
        {kit.hasInput && (
          <Input
            // Enter empties the field: a new key draws it again with the words searched.
            key={'buscar-' + panel.searches}
            placeholder="Buscar issues y PRs"
            value={panel.words}
            submitLabel={panel.isPartial ? 'buscar en todo GitHub' : 'buscar'}
            onInput={value => {
              panel.words = value
              redraw($)
            }}
            onSubmit={value => void searchAll($, value)}
          />
        )}
      </Box>
      <Box flexShrink={0}>
        <Link href={repo.url + '/issues/new'}>+ Crear issue</Link>
      </Box>
    </Box>
  )
  return frame(kit, top, drawGroups($, kit), drawFoot($, kit))
}

function matches(item: Item, words: string) {
  const text = [item.number, item.title, item.body, item.author, ...item.labels].join(' ').toLowerCase()
  return text.includes(words)
}

function drawGroups($: EngineInterface, kit: Kit) {
  const { ui } = kit
  const { Box, Text, Button } = ui
  const raw = panel.words.trim()
  const words = raw.toLowerCase().replace(/^#/, '')
  const found = raw && panel.found?.words === raw ? panel.found : undefined
  const pool = found ? [...new Map([...found.items, ...panel.items].map(item => [item.key, item])).values()] : panel.items
  const foundKeys = new Set(found?.items.map(item => item.key))
  const hits = pool.filter(item => !words || foundKeys.has(item.key) || matches(item, words))
  const open = hits.filter(item => item.isOpen)
  const shut = hits.filter(item => !item.isOpen).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const groups = [
    { name: 'pr', title: 'PRs abiertos', items: open.filter(item => item.kind === 'pr') },
    { name: 'issue', title: 'Issues abiertos', items: open.filter(item => item.kind === 'issue') },
    { name: 'shut', title: 'Cerrados', items: shut },
  ].filter(group => group.items.length)

  return (
    <Box flexDirection="column" rowGap={1}>
      {groups.map(({ name, title, items }) => {
        // A search opens every group; otherwise the closed ones start folded.
        const isOpen = !!words || (panel.kept.groups[name] ?? (name !== 'shut' || !open.length))
        return (
          <Box flexDirection="column" rowGap={kit.isTerminal ? 0 : 'xs'}>
            <Button key={'grupo-' + name} plain dimColor onPress={() => toggleGroup($, name, isOpen)}>
              {(isOpen ? '▾ ' : '▸ ') + title + ' · ' + items.length}
            </Button>
            {isOpen && items.map(item => drawRow($, kit, item))}
          </Box>
        )
      })}
      {!groups.length && (
        <Box flexDirection="column">
          <Text weight="semibold">{words ? 'Nada coincide con la búsqueda' : 'Este repo no tiene issues ni PRs'}</Text>
          {!!words && <Text dimColor>Prueba con otra palabra o con el número.</Text>}
        </Box>
      )}
      {panel.isPartial && (
        <Text dimColor>
          {panel.isSearching
            ? 'Buscando en GitHub…'
            : found?.trouble
              ? found.trouble.title + '. ' + found.trouble.help
              : found
                ? 'Incluye los resultados de todo el repositorio.'
                : 'Se muestran los más recientes. Para buscar en todo el repositorio, escribe y pulsa Enter.'}
        </Text>
      )}
    </Box>
  )
}

function drawRow($: EngineInterface, kit: Kit, item: Item) {
  const { ui } = kit
  const { Box, Text, Button } = ui
  const now = Date.now()
  const busy = isBusy(panel.asks.get(item.key))
  const { color, word } = LOOKS[item.look]
  const state = item.look === 'open' ? gist(item.body) || 'Sin descripción' : word
  const line = '#' + item.number + ' · ' + (busy ? 'Claude está trabajando en esto' : state)
  return (
    <Box flexDirection="column">
      <Button key={'item-' + item.key} plain label={'#' + item.number + ' ' + item.title} onPress={() => show($, item)}>
        <Box
          key={'fila-' + item.key}
          hover={kit.isTerminal ? { backgroundColor: 'userMessageBackground' } : undefined}
          columnGap={kit.isTerminal ? 1 : 'sm'}
          width="100%"
        >
          <Text color={busy ? 'inactive' : color}>{busy ? '◌' : icon(item.kind, item.look)}</Text>
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            <Box columnGap={2} justifyContent="space-between">
              <Box flexShrink={1}>
                <Text maxLines={2}>{item.title}</Text>
              </Box>
              <Box flexShrink={0}>
                <Text dimColor tabular>{brief(item.at, now)}</Text>
              </Box>
            </Box>
            <Text dimColor wrap="truncate-end">{line}</Text>
            {drawLabels(kit, item)}
          </Box>
        </Box>
      </Button>
      {item.closedBy.map(pr => drawChild($, kit, item, pr))}
    </Box>
  )
}

function drawLabels({ ui }: Kit, item: Item) {
  const { Box, Text } = ui
  if (!item.labels.length) return false
  return (
    <Box columnGap={1} flexWrap="wrap">
      {item.labels.map(label => (
        <Text dimColor size="caption" backgroundColor="userMessageBackground">{' ' + label + ' '}</Text>
      ))}
    </Box>
  )
}

/** The PR that closes an issue, under it. */
function drawChild($: EngineInterface, kit: Kit, parent: Item, pr: Item['closedBy'][number]) {
  const { ui } = kit
  const { Box, Text, Button, Link } = ui
  const known = panel.items.find(item => item.kind === 'pr' && item.url === pr.url)
  return (
    <Box paddingLeft={3} columnGap={1}>
      <Text dimColor>╰</Text>
      <Text color={LOOKS[pr.look].color}>⎇</Text>
      {known ? (
        <Button key={'hijo-' + parent.number + '-' + pr.number} plain onPress={() => show($, known)}>
          {'#' + pr.number}
        </Button>
      ) : (
        <Link href={pr.url}>{'#' + pr.number}</Link>
      )}
    </Box>
  )
}

function drawFoot($: EngineInterface, kit: Kit) {
  const { ui } = kit
  const { Box, Text, Button } = ui
  const finished = [...panel.asks].find(([, ask]) => ask.state === 'done')
  const status = panel.isReading
    ? 'Leyendo GitHub'
    : panel.trouble
      ? panel.repo ? panel.trouble.title : ''
      : finished
        ? 'Hay novedades de Claude en el #' + finished[0].split('-')[1]
        : 'Actualizado ' + ago(panel.readAt, Date.now())
  return (
    <Box
      columnGap={kit.isTerminal ? 1 : 'sm'}
      paddingX={1}
      marginTop={kit.isTerminal ? 1 : 0}
      alignItems="center"
      backgroundColor={kit.isTerminal ? 'userMessageBackground' : undefined}
    >
      {!panel.isReading && !!finished && <Text color="suggestion">●</Text>}
      <Box flexShrink={0}>
        <Text>{panel.repo?.name.split('/')[1] ?? 'Issues y PRs'}</Text>
      </Box>
      <Box flexGrow={1} flexShrink={1}>
        <Text dimColor wrap="truncate-end">{status}</Text>
      </Box>
      <Button key="actualizar" hotkey="a" onPress={() => refresh($)}>
        {panel.isReading ? 'Actualizando…' : 'Actualizar'}
      </Button>
    </Box>
  )
}

function drawTrouble({ ui }: Kit, trouble: Trouble) {
  const { Box, Text } = ui
  return (
    <Box flexDirection="column" rowGap={1}>
      <Text weight="semibold">{trouble.title}</Text>
      <Text dimColor>{trouble.help}</Text>
      {!!trouble.command && <Text mono>{'  ' + trouble.command}</Text>}
    </Box>
  )
}

/* One issue or PR */

function drawDetail($: EngineInterface, kit: Kit, item: Item) {
  const { ui, isTerminal } = kit
  const { Box, Text, Button, Link } = ui
  const reading = panel.readings.get(item.key)
  const detail = reading?.detail
  const isPr = item.kind === 'pr'
  const { color, word } = LOOKS[item.look]
  const facts = [
    word + ' ' + ago(item.at, Date.now()),
    item.author,
    ...(detail && isPr ? [plural(detail.commitCount, 'commit', 'commits')] : []),
  ].join(' · ')

  const top = (
    <Box flexDirection="column">
      <Box columnGap={2} marginBottom={isTerminal ? 1 : 0} alignItems="center">
        <Button key="volver" plain hotkey="v" onPress={() => back($)}>Volver</Button>
        <Box flexGrow={1}>
          <Text dimColor>{(isPr ? 'PR #' : 'Issue #') + item.number}</Text>
        </Box>
        <Button key="copiar" plain hotkey="c" onPress={press => copy($, item, press.surface)}>Copiar encargo</Button>
        <Link href={item.url}>Abrir en GitHub</Link>
      </Box>
      <Text weight="semibold" size="heading">{item.title}</Text>
      <Text dimColor>
        <Text color={color}>{icon(item.kind, item.look)}</Text>
        {' ' + facts}
        {detail?.hasConflicts && <Text color="error"> · Tiene conflictos</Text>}
      </Text>
      {drawLabels(kit, item)}
      {!!item.branch && <Text dimColor mono>{item.branch + ' → ' + item.base}</Text>}
      {isPr && drawTabs($, kit, item, detail)}
      <Text>{' '}</Text>
    </Box>
  )
  return frame(kit, top, drawBody($, kit, item, detail, reading?.trouble), drawAsk($, kit, item))
}

function drawBody($: EngineInterface, kit: Kit, item: Item, detail?: Detail, trouble?: Trouble) {
  const { ui } = kit
  const { Box, Text, Button } = ui
  if (trouble)
    return (
      <Box flexDirection="column" rowGap={1} alignItems="flex-start">
        {drawTrouble(kit, trouble)}
        <Button key="reintentar" onPress={() => readCurrent($, item)}>Reintentar</Button>
      </Box>
    )
  if (!detail) return <Text dimColor>Leyendo GitHub…</Text>
  return item.kind === 'pr' && panel.tab === 'diff' ? drawChanges($, kit, item, detail) : drawTalk(kit, item, detail)
}

function drawTabs($: EngineInterface, kit: Kit, item: Item, detail?: Detail) {
  const { ui, isTerminal } = kit
  const { Box, Text, Button } = ui
  const tab = (name: 'diff' | 'talk', hotkey: string, label: string, count?: number) => {
    const isOn = panel.tab === name
    return (
      <Box backgroundColor={isTerminal && isOn ? 'userMessageBackground' : undefined} paddingX={isTerminal ? 1 : 0}>
        <Button
          key={'pestana-' + name}
          hotkey={hotkey}
          plain={isTerminal ? true : undefined}
          dimColor={!isOn}
          variant={isOn ? 'primary' : 'secondary'}
          onPress={() => showTab($, name)}
        >
          {label + (count ? ' · ' + count : '')}
        </Button>
      </Box>
    )
  }
  const seen = detail?.files.filter(file => panel.kept.seen.includes(changeKey(item, file))).length ?? 0
  return (
    <Box columnGap={1} marginTop={1} flexWrap="wrap" alignItems="center">
      {tab('diff', '1', 'Cambios', detail?.fileCount)}
      {tab('talk', '2', 'Conversación', detail?.notes.length)}
      <Box flexGrow={1} />
      {!!seen && <Text dimColor>{seen + '/' + detail!.files.length + ' vistos'}</Text>}
      {detail && drawStat(kit, detail.add, detail.del)}
    </Box>
  )
}

function drawStat({ ui }: Kit, add: number, del: number) {
  const { Box, Text } = ui
  return (
    <Box columnGap={1} flexShrink={0}>
      {!!add && <Text color="success" tabular>{'+' + add}</Text>}
      {!!del && <Text color="error" tabular>{'−' + del}</Text>}
    </Box>
  )
}

/* Conversation */

function drawTalk(kit: Kit, item: Item, detail: Detail) {
  const { ui } = kit
  const { Box, Text } = ui
  const opening: Note = {
    author: item.author,
    verb: item.kind === 'pr' ? 'abrió el PR' : 'abrió el issue',
    at: item.createdAt,
    path: '',
    body: detail.body || 'Sin descripción.',
  }
  let room = TALK_BUDGET - Math.min(detail.body.length, TALK_BUDGET / 2)
  // The newest comments win the room there is.
  const kept = detail.notes.toReversed().filter(note => (room -= note.body.length) > 0).reverse()
  const left = detail.olderNotes + detail.notes.length - kept.length
  return (
    <Box flexDirection="column" rowGap={1}>
      {drawNote(kit, opening)}
      {!!detail.checks.length && drawChecks(kit, detail)}
      {!!detail.commits.length && drawCommits(kit, detail)}
      {left > 0 && <Text dimColor>{plural(left, 'comentario más', 'comentarios más') + ' en GitHub.'}</Text>}
      {kept.map(note => drawNote(kit, note))}
    </Box>
  )
}

function drawNote({ ui, isTerminal, columns }: Kit, note: Note) {
  const { Box, Text, Markdown } = ui
  const isLong = note.body.length > TALK_BUDGET / 2
  const body = isLong ? note.body.slice(0, TALK_BUDGET / 2) + '\n\n(Continúa en GitHub)' : note.body
  const text = readable(body) || 'Sin texto.'
  return (
    <Box flexDirection="column">
      <Text dimColor>
        <Text weight="semibold">{note.author}</Text>
        {' ' + note.verb + ' ' + ago(note.at, Date.now()) + (note.path ? ' en ' + note.path : '')}
      </Text>
      <Markdown text={isTerminal ? fitTables(text, columns) : text} />
    </Box>
  )
}

const RESULTS = {
  ok: { mark: '✓', color: 'success', word: 'Pasó' },
  bad: { mark: '✗', color: 'error', word: 'Falló' },
  running: { mark: '◌', color: 'inactive', word: 'En curso' },
}

function drawChecks({ ui }: Kit, detail: Detail) {
  const { Box, Text, Link } = ui
  return (
    <Box flexDirection="column">
      <Text weight="semibold">Checks</Text>
      {detail.checks.map(check => {
        const { mark, color, word } = RESULTS[check.result]
        return (
          <Box columnGap={1}>
            <Text color={color}>{mark}</Text>
            <Box flexGrow={1} flexShrink={1}>
              {check.url ? <Link href={check.url}>{check.name}</Link> : <Text wrap="truncate-end">{check.name}</Text>}
            </Box>
            <Box flexShrink={0}>
              <Text dimColor>{word}</Text>
            </Box>
          </Box>
        )
      })}
    </Box>
  )
}

function drawCommits({ ui }: Kit, detail: Detail) {
  const { Box, Text } = ui
  const older = detail.commitCount - detail.commits.length
  return (
    <Box flexDirection="column">
      <Text weight="semibold">Commits</Text>
      {older > 0 && <Text dimColor>{plural(older, 'anterior', 'anteriores') + ' en GitHub'}</Text>}
      {detail.commits.map(commit => (
        <Box columnGap={1}>
          <Text dimColor mono>{commit.sha}</Text>
          <Box flexGrow={1} flexShrink={1}>
            <Text wrap="truncate-end">{commit.title}</Text>
          </Box>
          <Box flexShrink={0}>
            <Text dimColor tabular>{brief(commit.at, Date.now())}</Text>
          </Box>
        </Box>
      ))}
    </Box>
  )
}

/* Changes */

function drawChanges($: EngineInterface, kit: Kit, item: Item, detail: Detail) {
  const { ui } = kit
  const { Box, Text } = ui
  let room = DIFF_BUDGET
  const rows = detail.files.map(file => {
    const key = changeKey(item, file)
    const isSeen = panel.kept.seen.includes(key)
    const choice = panel.folds.get(key)
    const fits = file.patch.length <= room
    const isOpen = choice ?? (!isSeen && file.patch.length <= LONG_PATCH && fits)
    if (isOpen && fits) room -= file.patch.length
    return drawFile($, kit, file, key, isOpen, isSeen, fits)
  })
  const left = detail.fileCount - detail.files.length
  return (
    <Box flexDirection="column" rowGap={kit.isTerminal ? 0 : 'sm'}>
      {rows}
      {!rows.length && <Text dimColor>Este PR no cambia archivos.</Text>}
      {left > 0 && <Text dimColor>{plural(left, 'archivo más', 'archivos más') + ' en GitHub.'}</Text>}
    </Box>
  )
}

const TAGS: Record<string, string> = { added: 'Nuevo', removed: 'Borrado' }

function drawFile($: EngineInterface, kit: Kit, file: FileChange, key: string, isOpen: boolean, isSeen: boolean, fits: boolean) {
  const { ui } = kit
  const { Box, Text, Button, Code } = ui
  const cut = file.path.lastIndexOf('/') + 1
  const why = !file.patch
    ? file.status === 'renamed'
      ? 'Solo cambió de nombre.'
      : 'GitHub no da una vista de texto de este archivo. Puedes verlo en GitHub.'
    : file.patch.length > DIFF_BUDGET
      ? 'El cambio es demasiado grande para mostrarlo aquí. Puedes verlo en GitHub.'
      : fits
        ? ''
        : 'No cabe junto a los demás. Pliega otro archivo para verlo.'
  return (
    <Box flexDirection="column">
      <Box columnGap={1} alignItems="center">
        <Box flexGrow={1} flexShrink={1}>
          <Button key={'archivo-' + key} plain onPress={() => toggleFile($, key, isOpen)}>
            {isOpen ? '▾ ' : '▸ '}
            <Text dimColor>{(file.from ? file.from + ' → ' : '') + file.path.slice(0, cut)}</Text>
            {file.path.slice(cut)}
          </Button>
        </Box>
        {!!TAGS[file.status] && <Text dimColor>{TAGS[file.status]!}</Text>}
        {drawStat(kit, file.add, file.del)}
        <Button key={'visto-' + key} plain dimColor={!isSeen} label={isSeen ? '☑' : '☐'} onPress={() => toggleSeen($, key)} />
      </Box>
      {isOpen && (why ? <Text dimColor>{'  ' + why}</Text> : <Code source={file.patch} path={file.path} format="diff" />)}
    </Box>
  )
}

/* "Enviar a Claude" */

function drawAsk($: EngineInterface, kit: Kit, item: Item): RenderElement | false {
  const { ui } = kit
  const { Box, Text, Button } = ui
  const ask = panel.asks.get(item.key)
  // The one accent of the panel: Claude's own color in the terminal, the app's main button elsewhere.
  const accent = (key: string, hotkey: string, label: string, onPress: () => void) =>
    kit.isTerminal ? (
      <Button key={key} hotkey={hotkey} onPress={onPress}><Text color="claude" weight="semibold">{label}</Text></Button>
    ) : (
      <Button key={key} variant="primary" onPress={onPress}>{label}</Button>
    )
  const sendButton = (label: string) => accent('enviar', 'e', label, () => arm($, item.key))
  const card = (title: string, sub: string, ...end: RenderElement[]) => (
    <Box borderStyle="round" borderColor="promptBorder" paddingX={1} columnGap={2} alignItems="center">
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        <Text>{title}</Text>
        {!!sub && <Text dimColor>{sub}</Text>}
      </Box>
      <Box columnGap={1} flexShrink={0}>{end}</Box>
    </Box>
  )

  if (panel.notice)
    return card(panel.notice, '', <Button key="cerrar" plain dimColor onPress={() => arm($, '')}>Cerrar</Button>)
  if (panel.armed === item.key)
    return card(
      '¿Enviar a Claude?',
      'En esta sesión, con uso de tu plan',
      <Button key="cancelar" hotkey="n" onPress={() => arm($, '')}>Cancelar</Button>,
      accent('confirmar', 's', 'Confirmar', () => send($, item)),
    )
  switch (ask?.state) {
    case 'sent':
      return card('Enviado a esta sesión', 'Empieza cuando Claude termine lo que está haciendo')
    case 'working':
      return card('Claude está trabajando en esto', 'Síguelo en el chat')
    case 'done':
      return card('Claude terminó', 'Actualiza para ver cambios', <Button key="actualizar" hotkey="a" onPress={() => refresh($)}>Actualizar</Button>, sendButton('Enviar otra vez'))
    case 'stopped':
      return card('Claude no terminó', 'El turno se interrumpió', sendButton('Enviar otra vez'))
    case 'failed':
      return card('El envío no entró en la sesión', ask.reason ?? '', sendButton('Enviar otra vez'))
  }
  if (!item.isOpen) return false
  return card(item.kind === 'pr' ? 'Pedir a Claude que lo revise' : 'Pedir a Claude que lo resuelva', '', sendButton('Enviar a Claude'))
}
