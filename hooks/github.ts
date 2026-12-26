import type { EngineInterface } from 'claude-code'

import { clean } from './text'

export type Kind = 'issue' | 'pr'
export type Look = 'open' | 'draft' | 'merged' | 'closed' | 'discarded'

export type Item = {
  key: string
  kind: Kind
  number: number
  title: string
  body: string
  url: string
  author: string
  look: Look
  isOpen: boolean
  /** When it was opened or, once closed, when it was closed. */
  at: string
  createdAt: string
  labels: string[]
  branch: string
  base: string
  /** The PRs GitHub links as closing this issue. */
  closedBy: { number: number; title: string; look: Look; url: string }[]
}

export type Repo = { host: string; name: string; url: string }

export type Listing = {
  items: Item[]
  /** Whether GitHub has more than was read. */
  isPartial: boolean
}

export type Note = { author: string; verb: string; at: string; path: string; body: string }
export type Check = { name: string; url: string; result: 'ok' | 'bad' | 'running' }
export type Commit = { sha: string; title: string; author: string; at: string }
export type FileChange = {
  path: string
  from: string
  status: string
  add: number
  del: number
  patch: string
}

export type Detail = {
  body: string
  notes: Note[]
  /** Comments GitHub has and this read left out. */
  olderNotes: number
  checks: Check[]
  commits: Commit[]
  commitCount: number
  files: FileChange[]
  fileCount: number
  add: number
  del: number
  hasConflicts: boolean
}

/** A failure the panel explains: what happened, and what the person can do. */
export class Trouble extends Error {
  title: string
  help: string
  command: string

  constructor(title: string, help: string, command = '') {
    super(title)
    this.title = title
    this.help = help
    this.command = command
  }
}

// gh reads its own session: this module never sees, stores or prints a token.
const ENV = {
  LC_ALL: 'C',
  NO_COLOR: '1',
  CLICOLOR_FORCE: '0',
  GH_PROMPT_DISABLED: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
}

const FILES_PER_PAGE = 100
const FILE_PAGES = 3

export function explain(stderr: string, exitCode = 1): Trouble {
  const has = (pattern: RegExp) => pattern.test(stderr)
  if (has(/none of the git remotes/i))
    return new Trouble(
      'Este repositorio no está en GitHub',
      'Ningún remoto de esta carpeta apunta a un servidor de GitHub que gh conozca. Si usas GitHub Enterprise, inicia sesión en él:',
      'gh auth login --hostname tu-servidor',
    )
  if (has(/not a git repository/i))
    return new Trouble(
      'Esta carpeta no es un repositorio',
      'Abre Claude Code en una carpeta clonada de GitHub para ver sus issues y PRs.',
    )
  if (has(/no git remotes/i))
    return new Trouble(
      'Este repositorio no está conectado a GitHub',
      'La carpeta usa git, pero no tiene ningún remoto. Conéctala a un repositorio de GitHub:',
      'git remote add origin <url>',
    )
  if (has(/HTTP 401|bad credentials/i))
    return new Trouble('Tu sesión de GitHub ya no es válida', 'Vuelve a iniciar sesión en una terminal:', 'gh auth login')
  if (exitCode === 4 || has(/gh auth login/i))
    return new Trouble(
      'No has iniciado sesión en GitHub',
      'El panel usa tu sesión de gh. Iníciala en una terminal:',
      'gh auth login',
    )
  if (has(/SAML|single sign-on/i))
    return new Trouble(
      'Tu organización pide autorizar el acceso',
      'Autoriza tu sesión de gh con el inicio de sesión único (SSO):',
      'gh auth refresh',
    )
  if (has(/rate limit/i))
    return new Trouble('GitHub limitó las consultas por ahora', 'Espera unos minutos y pulsa Actualizar.')
  if (has(/could not resolve to a repository|HTTP 404|HTTP 403/i))
    return new Trouble(
      'Tu cuenta no puede ver este repositorio',
      'Puede ser privado, haber cambiado de nombre o pertenecer a otra de tus cuentas. Para cambiar de cuenta:',
      'gh auth switch',
    )
  if (has(/error connecting|dial tcp|no such host|could not resolve host|timeout|network|connection/i))
    return new Trouble('No hay conexión con GitHub', 'Revisa tu conexión a internet y pulsa Actualizar.')
  const line = stderr.split('\n').find(each => each.trim()) ?? ''
  return new Trouble('No se pudo leer GitHub', clean(line).slice(0, 200) || 'gh terminó con un error y no dijo por qué.')
}

async function gh($: EngineInterface, cwd: string, args: string[]) {
  try {
    return await $.process.run(['gh', ...args], { cwd, env: ENV, timeoutMs: 60_000 })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (/ENOENT|not found|no such file/i.test(reason))
      throw new Trouble(
        'Falta GitHub CLI (gh)',
        'El panel lee GitHub con gh. Instálalo desde https://cli.github.com y después inicia sesión:',
        'gh auth login',
      )
    if (/still running|timed? ?out|timeout/i.test(reason))
      throw new Trouble('GitHub tardó demasiado en responder', 'Pulsa Actualizar para intentarlo otra vez.')
    throw new Trouble('No se pudo ejecutar gh', clean(reason).slice(0, 200))
  }
}

const parse = (text: string) =>
  JSON.parse(text, (_, value) => (typeof value === 'string' ? clean(value) : value))

/** GitHub can answer with data and errors at once; what did arrive is used. */
async function graphql(
  $: EngineInterface,
  cwd: string,
  repo: Repo,
  query: string,
  fields: string[],
  jq = '.',
) {
  const args = ['api', 'graphql', '--hostname', repo.host, '-f', 'query=' + query, ...fields, '--jq', jq]
  const ran = await gh($, cwd, args)
  let data: any
  try {
    data = parse(ran.stdout)?.data
  } catch {
    data = undefined
  }
  if (data && (data.repository || data.search)) return data
  throw ran.isStdoutTruncated
    ? new Trouble('La respuesta de GitHub es demasiado grande', 'Ábrelo en GitHub para verlo completo.')
    : explain(ran.stderr || ran.stdout, ran.exitCode)
}

const ownerAndName = (repo: Repo) => {
  const [owner = '', name = ''] = repo.name.split('/')
  return ['-f', 'owner=' + owner, '-f', 'name=' + name]
}

export async function findRepo($: EngineInterface, cwd: string): Promise<Repo> {
  const ran = await gh($, cwd, ['repo', 'view', '--json', 'nameWithOwner,url'])
  if (ran.exitCode !== 0) throw explain(ran.stderr || ran.stdout, ran.exitCode)
  const { nameWithOwner, url } = parse(ran.stdout)
  return { host: new URL(url).host, name: nameWithOwner, url }
}

const SHARED =
  'number title body url state createdAt closedAt author { login } labels(first: 8) { nodes { name } }'
const ISSUE =
  SHARED +
  ' stateReason closedByPullRequestsReferences(first: 5, includeClosedPrs: true)' +
  ' { nodes { number title state isDraft url } }'
const PR = SHARED + ' isDraft headRefName baseRefName isCrossRepository headRepositoryOwner { login }'
const NEWEST = 'orderBy: { field: CREATED_AT, direction: DESC }'
const TOUCHED = 'orderBy: { field: UPDATED_AT, direction: DESC }'

const LIST =
  'query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {' +
  ' prs: pullRequests(states: OPEN, first: 100, ' + NEWEST + ') { totalCount nodes { ' + PR + ' } }' +
  ' issues(states: OPEN, first: 100, ' + NEWEST + ') { totalCount nodes { ' + ISSUE + ' } }' +
  ' shutPrs: pullRequests(states: [CLOSED, MERGED], first: 30, ' + TOUCHED + ') { totalCount nodes { ' + PR + ' } }' +
  ' shutIssues: issues(states: CLOSED, first: 30, ' + TOUCHED + ') { totalCount nodes { ' + ISSUE + ' } }' +
  ' } }'

const SEARCH =
  'query($q: String!) { search(query: $q, type: ISSUE, first: 50) { nodes {' +
  ' __typename ... on Issue { ' + ISSUE + ' } ... on PullRequest { ' + PR + ' } } } }'

function lookOf(node: any, kind: Kind): Look {
  if (node.state === 'OPEN') return node.isDraft ? 'draft' : 'open'
  if (node.state === 'MERGED') return 'merged'
  return kind === 'issue' && node.stateReason === 'NOT_PLANNED' ? 'discarded' : 'closed'
}

const login = (author: any): string => author?.login ?? 'usuario eliminado'

function itemOf(node: any, kind: Kind): Item {
  const isOpen = node.state === 'OPEN'
  const fork = node.isCrossRepository ? (node.headRepositoryOwner?.login ?? 'fork') + ':' : ''
  return {
    key: kind + '-' + node.number,
    kind,
    number: node.number,
    title: node.title,
    body: node.body ?? '',
    url: node.url,
    author: login(node.author),
    look: lookOf(node, kind),
    isOpen,
    at: isOpen ? node.createdAt : (node.closedAt ?? node.createdAt),
    createdAt: node.createdAt,
    labels: (node.labels?.nodes ?? []).map((label: any) => label.name),
    branch: node.headRefName ? fork + node.headRefName : '',
    base: node.baseRefName ?? '',
    closedBy: (node.closedByPullRequestsReferences?.nodes ?? [])
      .filter(Boolean)
      .map((pr: any) => ({ number: pr.number, title: pr.title, look: lookOf(pr, 'pr'), url: pr.url })),
  }
}

export async function readList($: EngineInterface, cwd: string, repo: Repo): Promise<Listing> {
  const trim = '.data.repository[].nodes[].body |= .[0:2000]'
  const { repository } = await graphql($, cwd, repo, LIST, ownerAndName(repo), trim)
  const lists: [any, Kind][] = [
    [repository.prs, 'pr'],
    [repository.issues, 'issue'],
    [repository.shutPrs, 'pr'],
    [repository.shutIssues, 'issue'],
  ]
  return {
    items: lists.flatMap(([list, kind]) =>
      (list?.nodes ?? []).filter(Boolean).map((node: any) => itemOf(node, kind)),
    ),
    isPartial: lists.some(([list]) => (list?.totalCount ?? 0) > (list?.nodes?.length ?? 0)),
  }
}

/** Searches the whole repository on GitHub, for what the list left out. */
export async function searchRepo($: EngineInterface, cwd: string, repo: Repo, words: string): Promise<Item[]> {
  const fields = ['-f', 'q=repo:' + repo.name + ' ' + words]
  const { search } = await graphql($, cwd, repo, SEARCH, fields, '.data.search.nodes[].body |= .[0:2000]')
  return search.nodes
    .filter((node: any) => node?.url?.startsWith(repo.url + '/'))
    .map((node: any) => itemOf(node, node.__typename === 'PullRequest' ? 'pr' : 'issue'))
}

const COMMENTS = 'comments(last: 100) { totalCount nodes { author { login } body createdAt } }'

const ISSUE_DETAIL =
  'query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) {' +
  ' item: issue(number: $number) { body ' + COMMENTS + ' } } }'

const PR_DETAIL =
  'query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) {' +
  ' item: pullRequest(number: $number) { body mergeable additions deletions changedFiles ' + COMMENTS +
  ' reviews(last: 50) { totalCount nodes { author { login } body state submittedAt' +
  ' comments(first: 50) { nodes { author { login } body createdAt path line originalLine } } } }' +
  ' commits(last: 100) { totalCount nodes { commit {' +
  ' abbreviatedOid messageHeadline committedDate author { name user { login } } } } }' +
  ' head: commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { __typename' +
  ' ... on CheckRun { name status conclusion detailsUrl }' +
  ' ... on StatusContext { context state targetUrl } } } } } } }' +
  ' } } }'

const VERBS: Record<string, string> = {
  APPROVED: 'aprobó',
  CHANGES_REQUESTED: 'pidió cambios',
  COMMENTED: 'comentó',
  DISMISSED: 'revisión descartada',
}

function checkOf(node: any): Check {
  const isRun = node.__typename === 'CheckRun'
  const state: string = (isRun ? node.conclusion : node.state) ?? ''
  const isRunning = isRun ? node.status !== 'COMPLETED' : /^(PENDING|EXPECTED)$/.test(state)
  return {
    name: (isRun ? node.name : node.context) ?? 'check',
    url: (isRun ? node.detailsUrl : node.targetUrl) ?? '',
    result: isRunning ? 'running' : /^(SUCCESS|NEUTRAL|SKIPPED)$/.test(state) ? 'ok' : 'bad',
  }
}

function notesOf(item: any): Note[] {
  const comment = (node: any, path = ''): Note => ({
    author: login(node.author),
    verb: 'comentó',
    at: node.createdAt,
    path,
    body: node.body,
  })
  const reviews = (item.reviews?.nodes ?? []).flatMap((review: any): Note[] => {
    const inline = (review.comments?.nodes ?? []).map((node: any) => {
      const line = node.line ?? node.originalLine
      return comment(node, node.path + (line ? ':' + line : ''))
    })
    // A review that only carries inline comments says nothing by itself.
    if (!review.submittedAt || (review.state === 'COMMENTED' && !review.body)) return inline
    const verdict = { ...comment(review), verb: VERBS[review.state] ?? 'revisó', at: review.submittedAt }
    return [verdict, ...inline]
  })
  return [...(item.comments?.nodes ?? []).map((node: any) => comment(node)), ...reviews].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at),
  )
}

const FILE_FIELDS =
  '[.[] | {path: .filename, from: (.previous_filename // ""), status,' +
  ' add: .additions, del: .deletions, patch: (.patch // "")}]'

async function readFiles($: EngineInterface, cwd: string, repo: Repo, number: number): Promise<FileChange[]> {
  const files: FileChange[] = []
  for (let page = 1; page <= FILE_PAGES; page++) {
    const path = 'repos/' + repo.name + '/pulls/' + number + '/files?per_page=' + FILES_PER_PAGE + '&page=' + page
    const ran = await gh($, cwd, ['api', '--hostname', repo.host, path, '--jq', FILE_FIELDS])
    if (ran.exitCode !== 0) throw explain(ran.stderr || ran.stdout, ran.exitCode)
    if (ran.isStdoutTruncated)
      throw new Trouble('Los cambios de este PR son demasiado grandes', 'Ábrelo en GitHub para verlos completos.')
    const batch: FileChange[] = parse(ran.stdout)
    files.push(...batch)
    if (batch.length < FILES_PER_PAGE) break
  }
  return files
}

export async function readDetail($: EngineInterface, cwd: string, repo: Repo, item: Item): Promise<Detail> {
  const isPr = item.kind === 'pr'
  const fields = [...ownerAndName(repo), '-F', 'number=' + item.number]
  const [{ repository }, files] = await Promise.all([
    graphql($, cwd, repo, isPr ? PR_DETAIL : ISSUE_DETAIL, fields),
    isPr ? readFiles($, cwd, repo, item.number) : [],
  ])
  const node = repository.item
  if (!node) throw new Trouble('GitHub no devolvió el #' + item.number, 'Puede que lo hayan movido o borrado.')
  const older = (list: any) => Math.max(0, (list?.totalCount ?? 0) - (list?.nodes?.length ?? 0))
  const rollup = node.head?.nodes?.[0]?.commit?.statusCheckRollup
  return {
    body: node.body ?? '',
    notes: notesOf(node),
    olderNotes: older(node.comments) + older(node.reviews),
    checks: (rollup?.contexts?.nodes ?? []).filter(Boolean).map(checkOf),
    commits: (node.commits?.nodes ?? []).map(({ commit }: any) => ({
      sha: commit.abbreviatedOid,
      title: commit.messageHeadline,
      author: commit.author?.user?.login ?? commit.author?.name ?? '',
      at: commit.committedDate,
    })),
    commitCount: node.commits?.totalCount ?? 0,
    files,
    fileCount: node.changedFiles ?? 0,
    add: node.additions ?? 0,
    del: node.deletions ?? 0,
    hasConflicts: node.mergeable === 'CONFLICTING',
  }
}
