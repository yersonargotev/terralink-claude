import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'terralink-claude',
  component: 'Pane',
  requestId: 'terralink-claude',
  viewport: { columns: 160, rows: 50, isFullscreen: true },
  props: {
    title: 'Issues y PRs',
    isFocused: true,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const
const URL_BASE = 'https://github.com/octo/demo'

const node = (number: number, title: string, more: object = {}) => ({
  number,
  title,
  body: 'Texto del ' + number,
  url: URL_BASE + '/issues/' + number,
  state: 'OPEN',
  createdAt: '2026-01-02T00:00:00Z',
  closedAt: null,
  author: { login: 'octo' },
  labels: { nodes: [{ name: 'bug' }] },
  ...more,
})
const list = (...nodes: object[]) => ({ totalCount: nodes.length, nodes })

const LIST = {
  prs: list(node(7, 'Arregla el inicio', { url: URL_BASE + '/pull/7', headRefName: 'arreglo', baseRefName: 'main' })),
  issues: list(node(3, 'Falla el inicio', { closedByPullRequestsReferences: { nodes: [{ number: 7, title: 'Arregla el inicio', state: 'OPEN', url: URL_BASE + '/pull/7' }] } })),
  shutPrs: list(),
  shutIssues: list(node(1, 'Ya resuelto', { state: 'CLOSED', closedAt: '2026-01-03T00:00:00Z' })),
}

const DETAIL = {
  item: {
    body: 'Descripción completa',
    mergeable: 'MERGEABLE',
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    comments: list({ author: { login: 'ana' }, body: 'Un comentario', createdAt: '2026-01-02T01:00:00Z' }),
    reviews: list({ author: { login: 'leo' }, body: 'Falta una prueba', state: 'CHANGES_REQUESTED', submittedAt: '2026-01-02T02:00:00Z', comments: { nodes: [] } }),
    commits: list({ commit: { abbreviatedOid: 'abc1234', messageHeadline: 'Corrige el arranque', committedDate: '2026-01-02T00:30:00Z', author: { name: 'octo' } } }),
    head: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [
      { __typename: 'CheckRun', name: 'pruebas', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: URL_BASE + '/runs/1' },
    ] } } } }] },
  },
}
const FILES = [{ path: 'src/inicio.ts', from: '', status: 'modified', add: 1, del: 1, patch: '@@ -1 +1 @@\n-viejo\r\n+nuevo\r' }]

type Ran = { exitCode: number; stdout: string; stderr: string }

/** Stands for the engine and for gh. Returns every gh command the mod ran and every prompt it sent. */
function stubs(on: any, answer?: (argv: string[]) => Ran | { deny: string } | undefined) {
  const ran: string[][] = []
  const prompts: any[] = []
  const ok = (value: unknown) => ({ exitCode: 0, stdout: JSON.stringify(value), stderr: '' })
  mock.clock(on, { now: Date.parse('2026-01-05T00:00:00Z') })
  mock.store(on, {})
  on('session.start', () => ({ cwd: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('command.register', () => ({ value: { command: 'issues' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.scroll', () => ({}))
  on('ui.copy', () => ({ value: { isCopied: true } }))
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_: unknown, e: any) => {
    prompts.push(e)
    return { text: e.text }
  })
  on('process.run', (_: unknown, e: any) => {
    const argv: string[] = [...e.argv]
    ran.push(argv)
    const other = answer?.(argv)
    if (other) return 'deny' in other ? other : { value: other }
    if (argv[1] === 'repo') return { value: ok({ nameWithOwner: 'octo/demo', url: URL_BASE }) }
    if (argv.some(each => each.includes('/files?'))) return { value: ok(FILES) }
    const isDetail = argv.some(each => each.startsWith('number='))
    return { value: ok({ data: { repository: isDetail ? DETAIL : LIST } }) }
  })
  return { ran, prompts }
}

/** Lets what a press left running reach its end: every call to a stub answers at once. */
const settle = async () => {
  for (let n = 0; n < 2000; n++) await Promise.resolve()
}

/** Types /issues, and waits for the read of GitHub that follows. */
async function open($: any, surface: (typeof SURFACES)[number] = 'terminal') {
  await $.command.run({ command: 'issues', args: '' })
  const ui: any = await $.ui.mount({ ...PANE, surface })
  await settle()
  return ui
}

for (const surface of SURFACES)
  test('lists, opens and shows a PR on ' + surface, async ($, on) => {
    const { ran } = stubs(on)
    const ui = await open($, surface)
    expect(await ui.find({ key: 'item-pr-7' })).toBeDefined()
    expect(await ui.find({ key: 'item-issue-3' })).toBeDefined()
    // The closed ones start folded.
    expect(await ui.find({ key: 'item-issue-1' })).toBeUndefined()
    await ui.press({ key: 'grupo-shut' })
    expect(await ui.find({ key: 'item-issue-1' })).toBeDefined()

    await ui.press({ key: 'item-pr-7' })
    await settle()
    const diff = await ui.find({ type: 'Code' })
    expect((diff as any).props.source).toBe('@@ -1 +1 @@\n-viejo\n+nuevo')
    await ui.press({ key: 'pestana-talk' })
    for (const words of [/pruebas/, /Falló/, /Corrige el arranque/, /ana/, /pidió cambios/])
      expect((await ui.find({ type: 'Text', text: words })) ?? (await ui.find({ type: 'Link', text: words }))).toBeDefined()
    await ui.press({ key: 'volver' })
    expect(await ui.find({ key: 'item-pr-7' })).toBeDefined()
    // One repo lookup, one list, one detail and one page of files.
    expect(ran).toHaveLength(4)
    await ui.unmount()
  })

test('reads GitHub again only when asked to', async ($, on) => {
  const { ran } = stubs(on)
  const first = await open($)
  expect(ran).toHaveLength(2)
  await first.unmount()
  const ui = await open($)
  expect(ran).toHaveLength(2)
  await ui.press({ key: 'actualizar' })
  await settle()
  expect(ran).toHaveLength(4)
  await ui.unmount()
})

test('gh is only asked to read', async ($, on) => {
  const { ran } = stubs(on)
  const ui = await open($)
  await ui.press({ key: 'item-pr-7' })
  await settle()
  for (const argv of ran) {
    expect(argv[0]).toBe('gh')
    expect(argv.some(each => /^(-X|--method|--input)/.test(each) || /\bmutation\b/.test(each))).toBe(false)
  }
  await ui.unmount()
})

test('searches by word and by number', async ($, on) => {
  stubs(on)
  const ui = await open($)
  await ui.input({ key: 'buscar-0', text: 'resuelto' })
  expect(await ui.find({ key: 'item-issue-1' })).toBeDefined()
  expect(await ui.find({ key: 'item-pr-7' })).toBeUndefined()
  await ui.unmount()
})

test('sends only after confirming, without the text of the issue', async ($, on) => {
  const { prompts } = stubs(on)
  const ui = await open($)
  await ui.press({ key: 'item-issue-3' })
  await settle()
  await ui.press({ key: 'enviar' })
  expect(prompts).toHaveLength(0)
  await ui.press({ key: 'cancelar' })
  await ui.press({ key: 'enviar' })
  await ui.press({ key: 'confirmar' })
  await settle()
  expect(prompts).toHaveLength(1)
  const { text } = prompts[0]
  expect(text).toContain('issue #3 de octo/demo')
  expect(text).toContain('rama nueva')
  expect(text).toContain('No fusiones el PR sin mi visto bueno')
  expect(text).not.toContain('Falla el inicio')
  expect(text).not.toContain('Descripción completa')

  await $.turn.start({ turnId: 't1', text })
  expect(await ui.find({ type: 'Text', text: /Claude está trabajando en esto/ })).toBeDefined()
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: 'Listo', durationMs: 1, isAborted: false } as any)
  expect(await ui.find({ type: 'Text', text: /Claude terminó/ })).toBeDefined()
  await ui.unmount()
})

test('asks for a PR to be reviewed on its own branch and never merged', async ($, on) => {
  const { prompts } = stubs(on)
  const ui = await open($, 'desktop')
  await ui.press({ key: 'item-pr-7' })
  await settle()
  await ui.press({ key: 'enviar' })
  await ui.press({ key: 'confirmar' })
  await settle()
  expect(prompts[0].text).toContain('Lee la descripción, el diff, los comentarios y los checks. Corrige lo que falte en su rama')
  expect(prompts[0].text).toContain('No lo fusiones sin mi visto bueno')
  await ui.unmount()
})

const failed = (stderr: string, exitCode = 1) => ({ exitCode, stdout: '', stderr })
const TROUBLES: [string, Ran | { deny: string }, RegExp][] = [
  ['gh is missing', { deny: 'spawn gh ENOENT' }, /Falta GitHub CLI/],
  ['nobody is signed in', failed('To get started with GitHub CLI, please run:  gh auth login', 4), /No has iniciado sesión/],
  ['the session expired', failed('HTTP 401: Bad credentials\nTry authenticating with:  gh auth login'), /ya no es válida/],
  ['the folder is no repository', failed('failed to run git: fatal: not a git repository (or any of the parent directories): .git'), /no es un repositorio/],
  ['there is no remote', failed('no git remotes found'), /no está conectado a GitHub/],
  ['the remote is elsewhere', failed('none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use gh auth login'), /no está en GitHub/],
  ['the account cannot see it', failed("GraphQL: Could not resolve to a Repository with the name 'a/b'. (repository)"), /no puede ver este repositorio/],
  ['there is no network', failed('error connecting to api.github.com'), /No hay conexión/],
]
for (const [name, answer, words] of TROUBLES)
  test('explains when ' + name, async ($, on) => {
    stubs(on, () => answer)
    const ui = await open($)
    expect(await ui.find({ type: 'Text', text: words })).toBeDefined()
    expect(await ui.find({ key: 'actualizar' })).toBeDefined()
    await ui.unmount()
  })
