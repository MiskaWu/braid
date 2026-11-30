// braid：Claude 的多帳號工具。/braid 打開面板：帳號頁一定有，其餘分頁依使用者選的用法出現：
//   帳號：這台電腦認得的帳號與各自的用量；新增帳號（一年期憑證，存在系統鑰匙圈）；
//         從其他帳號搬過來（遷移是一次性的動作，不是用法；第一次遇到時輸入框上方也會問一次，/braid migrate 也能直接開）
//   切換：用量快到門檻時，輸入框上方提醒你在桌面 app 換成哪個帳號（braid 不替你換、不開視窗接著做）
//   同步：桌面 app 開著時，把現在登入的帳號的側欄對話自動複製到另一個帳號，換過去就看得到
//   歸屬：依資料夾決定新頁（artifact）用哪個帳號發布
// 自動同步只寫沒登入的那個帳號的側欄資料夾（app 開著也安全，見 mirror.ts）。其餘寫入桌面 app 資料的事
// （遷移、同步環境、還原）一律交給 tool/ 的工具在獨立視窗做：它會等 app 結束、先備份。
// mod 本身不碰登入憑證：新增帳號是 tool/cli、tool/windows 的腳本在新視窗裡自己取用。
// 引擎不准把 $ 經由資料結構傳遞，所以動作的分派寫成 switch，畫面的函式直接收 $。
import { atom, read, update } from 'claude-code'
import type { ElementTable, EngineInterface, Register } from 'claude-code'

import type {
  BraidSignIn,
  BraidAccount,
  BraidAdd,
  BraidCredential,
  BraidKeep,
  BraidMirror,
  BraidMirrorTarget,
  BraidPolicy,
  BraidPlatform,
  BraidUpdate,
  BraidSwitch,
  BraidSync,
  BraidTab,
  BraidUsage,
  BraidUses,
} from '../types'
import { backupLabel, desktopPaths, listToolBackups, listTrash, scanDesktop, type DesktopEnv, type DesktopIo, type DesktopPaths } from './desktop'
import { manualPath, parseDryRun, planLaunch, toolArgs, type ToolRequest } from './launch'
import { mirrorSessions, orgDirOf, parseSpec, type MirrorIo, type MirrorMemory } from './mirror'
import { noticeLayout, type Notice } from './band'
import { accountCard, backupTiles, header, ownerHero, rankRow, switchHero, syncFlow, usageStrip, useIcon, type Window } from './visual'
import { ANY, draftGroups, dropRule, insideAny, normalizePolicy, projectOf, ruleFor, sameSide, setRule, verdictFor, type FolderRemotes, type Verdict } from './policy'
import { isNewPage, pageQuestion, parseIndex, pendingTwin, projectSlug, serializeIndex, titleOf, urlIn, type PageChoice, type PageEntry, type PageIndex } from './pages'
import {
  absorbTokenTwin,
  bandFor,
  candidates,
  classifyOrg,
  DEFAULT_KEEP,
  DEFAULT_SWITCH,
  DEFAULT_SYNC,
  defaultLabel,
  effectivePct,
  expiredFiles,
  extraToolBackups,
  FIVE_HOUR_CHOICES,
  fmtBytes,
  fmtReset,
  meter,
  claudeJsonAt,
  diagnosisLines,
  migrateSources,
  mirrorTargets,
  combineMirror,
  syncedTargets,
  syncGroup,
  joinSync,
  leaveSync,
  nameOf,
  normalizeAccount,
  normalizeFolder,
  normalizeKeep,
  normalizeMirror,
  normalizeSwitch,
  normalizeSync,
  normalizeUses,
  orderedIds,
  isNewer,
  isOrgId,
  KEEP_COPIES_CHOICES,
  KEEP_DAYS_CHOICES,
  lookOf,
  PALETTE,
  COLOR_NAMES,
  parseTz,
  partnersOf,
  seenFromClaudeJson,
  SEVEN_DAY_CHOICES,
  syncRequest,
  MAX_SYNC,
  switchByOf,
  syncRows,
  sameEmail,
  upsertSeen,
  usageFrom,
  WINDOW_NAMES,
  type RateLimit,
  type Seen,
  type Why,
} from './model'
import { claudeInstall, claudeLookup, newCredentialId, newestFirst, planTerminal, removeFile, removeToolBackup, secretDelete, type TerminalPlan } from './terminal'

type $ = EngineInterface
// Svg：桌面 app 與手機畫成圖；終端機（ui.Svg 是 undefined）照舊用文字
type UI = Pick<ElementTable<'terminal'>, 'Box' | 'Text' | 'Button' | 'Input' | 'Select'> & { Svg?: ElementTable<'desktop'>['Svg'] }

const PANE = 'braid'

const platformAtom = atom({ plugin: 'braid', key: 'platform' } as const, null)
const usesAtom = atom({ plugin: 'braid', key: 'uses' } as const, null)
const draftUsesAtom = atom({ plugin: 'braid', key: 'draftUses' } as const, { switch: false, sync: false, policy: false })
const tabAtom = atom({ plugin: 'braid', key: 'tab' } as const, 'accounts')
const accountsAtom = atom({ plugin: 'braid', key: 'accounts' } as const, {})
const currentAtom = atom({ plugin: 'braid', key: 'current' } as const, null)
const liveAtom = atom({ plugin: 'braid', key: 'live' } as const, null)
const switchAtom = atom({ plugin: 'braid', key: 'switch' } as const, DEFAULT_SWITCH)
const syncAtom = atom({ plugin: 'braid', key: 'sync' } as const, DEFAULT_SYNC)
const desktopAtom = atom({ plugin: 'braid', key: 'desktop' } as const, null)
const addAtom = atom({ plugin: 'braid', key: 'add' } as const, null)
const addFormAtom = atom({ plugin: 'braid', key: 'addForm' } as const, { label: '', email: '', org: '' })
const editingAtom = atom({ plugin: 'braid', key: 'editing' } as const, null)
const noticeAtom = atom({ plugin: 'braid', key: 'notice' } as const, null)
const snoozeAtom = atom({ plugin: 'braid', key: 'snooze' } as const, null)
const mirrorAtom = atom({ plugin: 'braid', key: 'mirror' } as const, null)
const keepAtom = atom({ plugin: 'braid', key: 'keep' } as const, DEFAULT_KEEP)
const updateAtom = atom({ plugin: 'braid', key: 'update' } as const, null)
const policyAtom = atom({ plugin: 'braid', key: 'policy' } as const, { rules: [] })
const confirmingAtom = atom({ plugin: 'braid', key: 'confirming' } as const, null)
const pagesAtom = atom({ plugin: 'braid', key: 'pages' } as const, null)
const draftAtom = atom({ plugin: 'braid', key: 'draft' } as const, null)
const newOwnerAtom = atom({ plugin: 'braid', key: 'newOwner' } as const, null)
const skipAskAtom = atom({ plugin: 'braid', key: 'skipAsk' } as const, null)
const skipWaitingAtom = atom({ plugin: 'braid', key: 'skipWaiting' } as const, false)
const viaTokenAtom = atom({ plugin: 'braid', key: 'viaToken' } as const, false)
const signInAtom = atom({ plugin: 'braid', key: 'signIn' } as const, null)
const helpAtom = atom({ plugin: 'braid', key: 'help' } as const, null)
const migrateAskedAtom = atom({ plugin: 'braid', key: 'migrateAsked' } as const, [])
const tzAtom = atom({ plugin: 'braid', key: 'tz' } as const, 0)

// ── 指令 ────────────────────────────────────────────────────

type ActionName = 'migrate' | 'accounts' | 'switch' | 'sync' | 'policy' | 'diagnose'
type Action = { name: ActionName; aliases: readonly string[]; usage: string; summary: string }

const ACTIONS: readonly Action[] = [
  { name: 'accounts', aliases: ['帳號'], usage: 'accounts', summary: '打開面板的帳號頁：這台電腦的帳號與用量、新增帳號' },
  { name: 'switch', aliases: ['切換'], usage: 'switch', summary: '打開面板的切換頁：用量快用完時提醒你換哪個帳號' },
  { name: 'sync', aliases: ['同步'], usage: 'sync', summary: '打開面板的同步頁：桌面 app 的兩個帳號自動同步對話，額度用完換過去就能接著做' },
  { name: 'policy', aliases: ['歸屬'], usage: 'policy', summary: '打開面板的歸屬頁：資料夾歸哪個帳號、待發布的頁' },
  {
    name: 'diagnose',
    aliases: ['診斷'],
    usage: '診斷',
    summary: '列出這個對話在哪裡跑、帳號是怎麼認出來的、讀了哪些檔：出問題時把結果貼給幫你的人（不含任何憑證）',
  },
  {
    name: 'migrate',
    aliases: ['遷移'],
    usage: 'migrate [試跑]',
    summary: '把桌面 app 舊帳號的側欄對話與已儲存的環境搬到目前帳號（開獨立視窗執行；試跑只列計畫）',
  },
]

/** 拆出動作與其餘參數：`migrate 試跑` → migrate、`試跑`。 */
export function parseCommand(args: string): { action: Action | undefined; word: string; rest: string } {
  const [word = '', ...rest] = args.trim().split(/\s+/)
  const action = ACTIONS.find(a => a.name === word.toLowerCase() || a.aliases.includes(word))
  return { action, word, rest: rest.join(' ') }
}

function help(prefix?: string): string {
  const lines = ACTIONS.map(a => `  /braid ${a.usage}\n      ${a.summary}`)
  return [...(prefix ? [prefix, ''] : []), '用法：', '  /braid\n      打開 braid 面板', ...lines].join('\n')
}

// ── 環境 ────────────────────────────────────────────────────

async function detectPlatform($: $): Promise<BraidPlatform> {
  if (await $.env.get('WSL_DISTRO_NAME')) return 'wsl'
  if ((await $.env.get('OS')) === 'Windows_NT') return 'windows'
  try {
    const { exitCode, stdout } = await $.process.run(['uname', '-s'])
    if (exitCode === 0 && stdout.trim() === 'Darwin') return 'mac'
  } catch {
    // 沒有 uname 就當其他平台
  }
  return 'other'
}

async function tmpDir($: $, platform: BraidPlatform): Promise<string> {
  if (platform === 'windows') return (await $.env.get('TEMP')) ?? (await $.env.get('TMP')) ?? 'C:\\Windows\\Temp'
  if (platform === 'mac') return (await $.env.get('TMPDIR')) ?? '/tmp'
  return '/tmp'
}

/**
 * claude 執行檔的完整路徑；哪裡都找不到是 null。新增帳號、更新都從這裡拿，不各自猜。
 * 找的順序在 terminal.ts 的 claudeLookup：跑這個對話的那支、PATH、常見安裝位置、桌面 app 自帶的（新版先）。
 */
async function findClaude($: $, platform: BraidPlatform): Promise<string | null> {
  const where = claudeLookup(platform, {
    execPath: await $.env.get('CLAUDE_CODE_EXECPATH'),
    path: await $.env.get('PATH'),
    home: platform === 'windows' ? await $.env.get('USERPROFILE') : await $.env.get('HOME'),
    appData: platform === 'windows' ? await $.env.get('APPDATA') : undefined,
  })
  const exists = (path: string) => $.fs.exists(path).catch(() => false)
  const list = (dir: string) => $.fs.list(dir).catch(() => [])
  for (const file of where.files) if (await exists(file)) return file
  const sep = platform === 'windows' ? '\\' : '/'
  for (const { dir, exe } of where.bundles) {
    const entries = await list(dir)
    for (const name of newestFirst(entries.map(e => e.name))) {
      const at = `${dir}${sep}${name}`
      if (exe === null) {
        if (entries.find(e => e.name === name)?.kind === 'file') return at
        continue
      }
      if (await exists(`${at}${sep}${exe}`)) return `${at}${sep}${exe}`
      for (const sub of await list(at)) {
        if (sub.kind === 'dir' && (await exists(`${at}${sep}${sub.name}${sep}${exe}`))) return `${at}${sep}${sub.name}${sep}${exe}`
      }
    }
  }
  return null
}

/** 找不到 claude 時怎麼跟使用者說：做什麼要用到它、在哪裡執行哪一行裝。 */
function noClaudeText(platform: BraidPlatform, need: string): { text: string; command: string } {
  const { shell, command } = claudeInstall(platform)
  return { text: `這台電腦找不到 Claude Code 的命令列程式（claude），${need}。請在${shell}執行下面這行安裝：`, command }
}

/** 當地與 UTC 差幾分鐘：用 date 問系統（外掛的執行環境不一定知道時區），Windows 用 JS 的。 */
async function localTz($: $, platform: BraidPlatform): Promise<number> {
  if (platform !== 'windows') {
    try {
      const r = await $.process.run(['date', '+%z'], { timeoutMs: 5_000 })
      if (r.exitCode === 0 && r.stdout.trim()) return parseTz(r.stdout)
    } catch {
      // 用下面的
    }
  }
  return -new Date().getTimezoneOffset()
}

/** 這個對話用的是哪個帳號：braid 開的視窗、桌面 app 給的環境變數、CLI 自己的登入，依序看。 */
async function seenNow($: $, platform: BraidPlatform): Promise<{ seen: Seen | null; signIn: BraidSignIn }> {
  const braid = await $.env.get('BRAID_ACCOUNT')
  if (braid) return { seen: { id: braid, email: null, orgId: null, orgName: null, source: 'token' }, signIn: { by: 'token', file: null } }
  const uuid = await $.env.get('CLAUDE_CODE_ACCOUNT_UUID')
  if (uuid) {
    return {
      seen: {
        id: uuid,
        email: (await $.env.get('CLAUDE_CODE_USER_EMAIL')) ?? null,
        orgId: (await $.env.get('CLAUDE_CODE_ORGANIZATION_UUID')) ?? null,
        orgName: null,
        source: 'desktop',
      },
      signIn: { by: 'desktop', file: null },
    }
  }
  // VS Code 插件與終端機：插件不給帳號的環境變數，只能讀 Claude Code 自己的登入
  const file = await claudeJsonFile($, platform)
  if (!file) return { seen: null, signIn: { by: 'none', file: null, why: 'no-file' } }
  let text: string
  try {
    text = await $.fs.read(file)
  } catch {
    return { seen: null, signIn: { by: 'none', file, why: 'unreadable' } }
  }
  const seen = seenFromClaudeJson(text)
  return seen ? { seen, signIn: { by: 'cli', file } } : { seen: null, signIn: { by: 'none', file, why: 'no-login' } }
}

/** Claude Code 自己的登入存在哪個 .claude.json（規則在 model.ts 的 claudeJsonAt：Windows 看 USERPROFILE）。 */
async function claudeJsonFile($: $, platform: BraidPlatform): Promise<string | null> {
  return claudeJsonAt(platform, {
    configDir: await $.env.get('CLAUDE_CONFIG_DIR'),
    home: await $.env.get('HOME'),
    userProfile: await $.env.get('USERPROFILE'),
  })
}

/** CLI 自己 /login 的帳號：讀 .claude.json（CLAUDE_CONFIG_DIR 或家目錄底下的）。 */
async function cliLoginSeen($: $, platform: BraidPlatform): Promise<Seen | null> {
  const file = await claudeJsonFile($, platform)
  if (!file) return null
  try {
    return seenFromClaudeJson(await $.fs.read(file))
  } catch {
    return null
  }
}

/** /braid 診斷：這個對話在哪裡跑、帳號怎麼認出來的、讀了哪些檔。不含任何憑證，信箱遮掉。 */
async function diagnose($: $): Promise<string> {
  const platform = (await read($, platformAtom)) ?? (await detectPlatform($))
  const accounts = await read($, accountsAtom)
  const current = await read($, currentAtom)
  const cur = current ? accounts[current] : undefined
  let version: string | null = null
  try {
    version = versionIn(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))
  } catch {
    version = null
  }
  const paths = platform === 'other' ? null : await desktopPaths(desktopIo($), await desktopEnv($), platform)
  let active: string | null = null
  if (paths) {
    try {
      const v: unknown = (JSON.parse(await $.fs.read(`${paths.appData}${platform === 'windows' ? '\\' : '/'}config.json`)) as Record<string, unknown>).lastKnownAccountUuid
      active = typeof v === 'string' && v ? v : null
    } catch {
      active = null
    }
  }
  const uses = await read($, usesAtom)
  const sy = await read($, syncAtom)
  const m = await read($, mirrorAtom)
  const names = { switch: '切換', sync: '同步', policy: '歸屬' } as const
  const label = (id: string) => accounts[id]?.label ?? `帳號 ${id.slice(0, 8)}…`
  const group = syncGroup(sy)
  const missed = m && !m.problem ? m.targets.filter(t => t.problem).map(t => `${label(t.to)}：${t.problem}`) : []
  const sync =
    uses?.sync && group.length >= 2
      ? `${sy.on ? '開' : '關'}，${group.map(label).join(' ↔ ')}${m ? `；上次 ${m.problem ? `沒同步成（${m.problem}）` : `新增 ${m.created}、更新 ${m.updated}、刪除 ${m.deleted}${missed.length > 0 ? `；沒同步成：${missed.join('、')}` : ''}`}` : ''}`
      : null
  return diagnosisLines({
    version,
    platform,
    entrypoint: (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) ?? null,
    signIn: await read($, signInAtom),
    account: cur ? { label: cur.label, id: cur.id, email: cur.email } : null,
    env: { home: (await $.env.get('HOME')) ?? null, userProfile: (await $.env.get('USERPROFILE')) ?? null, configDir: (await $.env.get('CLAUDE_CONFIG_DIR')) ?? null },
    desktop: paths ? { dir: paths.appData, active } : null,
    accounts: Object.values(accounts).map(a => a.label),
    uses: uses ? (Object.keys(names) as (keyof typeof names)[]).filter(k => uses[k]).map(k => names[k]) : [],
    sync,
    claude: await findClaude($, platform),
  }).join('\n')
}

// ── 存取：設定與帳號存在 $.store（跨對話），同時寫進 $.state 讓畫面重畫 ──

async function loadStore($: $): Promise<void> {
  const uses = normalizeUses(await $.store.get('uses'))
  const sw = normalizeSwitch(await $.store.get('switch'))
  const sy = normalizeSync(await $.store.get('sync'))
  const accounts: Record<string, BraidAccount> = {}
  for (const k of await $.store.keys()) {
    if (!k.startsWith('account:')) continue
    const a = normalizeAccount(await $.store.get(k))
    if (a) accounts[a.id] = a
  }
  const snooze = await $.store.get('snooze')
  const mirror = normalizeMirror(await $.store.get('mirror'))
  const keep = normalizeKeep(await $.store.get('keep'))
  const policy = normalizePolicy(await $.store.get('policy'))
  const asked = await $.store.get('migrateAsked')
  await update($, usesAtom, () => uses)
  await update($, switchAtom, () => sw)
  await update($, syncAtom, () => sy)
  await update($, accountsAtom, () => accounts)
  await update($, snoozeAtom, () => (typeof snooze === 'string' ? snooze : null))
  await update($, mirrorAtom, () => mirror)
  await update($, keepAtom, () => keep)
  await update($, policyAtom, () => policy)
  await update($, migrateAskedAtom, () => (Array.isArray(asked) ? asked.filter((x): x is string => typeof x === 'string') : []))
}

/** 輸入框上方「要不要從其他帳號搬過來」問過這個帳號了：之後不再問（帳號頁一直都能搬）。 */
async function markMigrateAsked($: $, id: string): Promise<void> {
  const asked = [...new Set([...(await read($, migrateAskedAtom)), id])]
  await $.store.set('migrateAsked', asked)
  await update($, migrateAskedAtom, () => asked)
}

async function putPolicy($: $, change: (p: BraidPolicy) => BraidPolicy): Promise<void> {
  const policy = change(await read($, policyAtom))
  await $.store.set('policy', policy)
  await update($, policyAtom, () => policy)
}

async function putAccount($: $, a: BraidAccount): Promise<void> {
  await $.store.set(`account:${a.id}`, a)
  await update($, accountsAtom, m => ({ ...m, [a.id]: a }))
}

async function dropAccount($: $, id: string): Promise<void> {
  await $.store.delete(`account:${id}`)
  await update($, accountsAtom, m => {
    const rest = { ...m }
    delete rest[id]
    return rest
  })
}

async function putUses($: $, uses: BraidUses): Promise<void> {
  await $.store.set('uses', uses)
  await update($, usesAtom, () => uses)
}

async function putSwitch($: $, change: (sw: BraidSwitch) => BraidSwitch): Promise<void> {
  const sw = change(await read($, switchAtom))
  await $.store.set('switch', sw)
  await update($, switchAtom, () => sw)
}

async function putSync($: $, change: (sy: BraidSync) => BraidSync): Promise<void> {
  const sy = change(await read($, syncAtom))
  await $.store.set('sync', sy)
  await update($, syncAtom, () => sy)
}

async function putKeep($: $, change: (k: BraidKeep) => BraidKeep): Promise<void> {
  const keep = change(await read($, keepAtom))
  await $.store.set('keep', keep)
  await update($, keepAtom, () => keep)
  await runPrune($, true) // 改短了就馬上清，畫面上的筆數跟著更新
  await ensureDesktop($, true)
}

const say = ($: $, text: string | null) => update($, noticeAtom, () => text)

// ── 用量 ────────────────────────────────────────────────────

async function onUsage($: $, rateLimits: readonly RateLimit[]): Promise<void> {
  const usage = usageFrom(rateLimits, await $.clock.now())
  if (!usage) return
  await update($, liveAtom, () => usage)
  const id = await read($, currentAtom)
  const account = id ? (await read($, accountsAtom))[id] : undefined
  if (account) await putAccount($, { ...account, usage })
  await refreshStatus($)
  // 快用完了：馬上再同步一次，換過去時連剛剛的對話都在（不在這個事件裡等，讀寫桌面 app 的資料夾要一點時間）
  const now = await $.clock.now()
  if (bandFor(await read($, accountsAtom), id, usage, await read($, switchAtom), now, null)) $.clock.after(1, () => runMirror($, 'urgent'))
}

/** 狀態列：開了用量切換才顯示目前帳號與用量（5 小時、7 天）。 */
async function refreshStatus($: $): Promise<void> {
  const uses = await read($, usesAtom)
  const id = await read($, currentAtom)
  const live = await read($, liveAtom)
  const account = id ? (await read($, accountsAtom))[id] : undefined
  const now = await $.clock.now()
  const five = effectivePct(live?.fiveHour ?? null, now)
  const seven = effectivePct(live?.sevenDay ?? null, now)
  const parts = [five !== null ? `5 小時 ${five}%` : null, seven !== null ? `7 天 ${seven}%` : null].filter(Boolean)
  $.ui.status(uses?.switch && account && parts.length > 0 ? `braid · ${account.label} ${parts.join(' · ')}` : undefined)
}

// ── 開視窗 ──────────────────────────────────────────────────

/** 依序執行計畫；開不了視窗、需要使用者自己執行時回 manual，失敗回原因。 */
async function runPlan($: $, plan: TerminalPlan): Promise<'ok' | 'manual' | { error: string }> {
  if ('unsupported' in plan) return { error: '這個平台不支援' }
  for (const step of plan.steps) {
    if ('write' in step) {
      await $.fs.write(step.write.path, step.write.text)
      continue
    }
    const r = await $.process.run(step.run, { timeoutMs: 60_000, ...(step.env ? { env: step.env } : {}) })
    if (r.exitCode === 3 && plan.manual) return 'manual'
    if (r.exitCode !== 0) return { error: (r.stderr || r.stdout).trim().split('\n').slice(-3).join('\n') || `結束碼 ${r.exitCode}` }
  }
  return 'ok'
}

/** 開遷移工具的視窗（遷移、同步、還原共用）。回給使用者看的一句話。 */
async function launchTool($: $, req: ToolRequest): Promise<string> {
  const platform = (await read($, platformAtom)) ?? (await detectPlatform($))
  if (platform === 'other') return 'Claude 桌面 app 只有 Windows 與 macOS 版，這台電腦上沒有桌面 app 的資料。'
  const args = toolArgs(platform, req)
  if ('unsafe' in args) return `資料夾「${args.unsafe}」的名稱裡有逗號、" 或 %，沒辦法用參數指定。請改用 /braid migrate，在工具的勾選清單裡選。`
  const tmp = platform === 'mac' ? await $.env.get('TMPDIR') : undefined
  const plan = planLaunch(platform, $.plugin.root, args, tmp)
  if ('unsupported' in plan) return '這個平台不支援。'
  for (const step of plan.actions) {
    if ('write' in step) {
      await $.fs.write(step.write.path, step.write.text)
      continue
    }
    const result = await $.process.run(step.run, { timeoutMs: 60_000 })
    if (result.exitCode !== 0) {
      const why = (result.stderr || result.stdout).trim().split('\n').slice(-3).join('\n')
      return `開不了工具的視窗（${why || `結束碼 ${result.exitCode}`}）。\n也可以直接雙擊：${manualPath(platform, $.plugin.root)}`
    }
  }
  if (req.dryRun) {
    return '已在另一個視窗開啟遷移工具（試跑：只列計畫、不寫入，Claude 不用結束）。\n看完計畫按任意鍵關閉那個視窗；要正式搬就按帳號頁的「搬過來…」，或打 /braid migrate。'
  }
  const quit = platform === 'mac' ? '選單列 Claude →「結束 Claude」（⌘Q）' : '右下角系統匣的 Claude 圖示按右鍵 →「結束」'
  const what = req.restore ? '還原工具' : req.from && req.projects ? '同步工具' : '遷移工具'
  return [
    `已在另一個視窗開啟${what}。`,
    `接下來照那個視窗的指示：先${quit}，只關掉視窗不夠。這個對話會跟著中斷，沒關係。`,
    '工具會先備份再寫入，最後問你要不要重新開啟 Claude；重開後在側欄找回這個對話即可。',
  ].join('\n')
}

async function migrate($: $, rest: string): Promise<string> {
  return launchTool($, { dryRun: parseDryRun(rest) })
}

// ── 面板 ────────────────────────────────────────────────────

async function openPane($: $, tab?: BraidTab): Promise<void> {
  if (tab) await update($, tabAtom, () => tab)
  await $.ui.open({ id: PANE, title: 'braid', columns: 64 })
  const shown = tab ?? (await read($, tabAtom))
  await ensureDesktop($)
  if (shown === 'policy') await refreshPages($)
}

async function setTab($: $, tab: BraidTab): Promise<void> {
  await update($, tabAtom, () => tab)
  await say($, null)
  await ensureDesktop($)
  if (tab === 'policy') await refreshPages($)
}

function desktopIo($: $): DesktopIo {
  return {
    list: path => $.fs.list(path),
    read: path => $.fs.read(path),
    exists: path => $.fs.exists(path),
    run: (argv, cwd) => $.process.run(argv, { timeoutMs: 15_000, ...(cwd ? { cwd } : {}) }),
  }
}

async function desktopEnv($: $): Promise<DesktopEnv> {
  return { home: await $.env.get('HOME'), appData: await $.env.get('APPDATA'), userProfile: await $.env.get('USERPROFILE') }
}

async function ensureDesktop($: $, force = false): Promise<void> {
  if (!force && (await read($, desktopAtom)) !== null) return
  const platform = (await read($, platformAtom)) ?? 'other'
  const scanned = await scanDesktop(desktopIo($), await desktopEnv($), platform)
  await update($, desktopAtom, () => scanned)
}

// ── 自動同步 ────────────────────────────────────────────────

// 每個對話各有一個計時器；跨對話用 $.store 的 mirrorAt 節流，同時開好幾個對話也大約一分鐘一次
let mirrorTimer: { cancel: () => void } | null = null
let probeTimer: { cancel: () => void } | null = null
let mirroring = false
// 桌面 app 的資料夾：WSL 裡要問 cmd.exe，不必每分鐘問一次
let pathsCache: DesktopPaths | null = null
const MIRROR_EVERY_MS = 60_000
/**
 * 快速檢查的間隔：只看兩個檔的修改時間與大小，一次幾毫秒（整個側欄資料夾列一次在 /mnt/c 上要 1～2 秒）。
 * 為什麼要有：只靠每分鐘一次，換帳號前最後一分鐘的封存、刪除來不及帶過去，換過去之後那個帳號是作用中、不能再寫，
 * 那幾則就一直留在側欄（2026-11-09 實測：封存後 16 秒登出換帳號，那則在新帳號沒封存）。
 */
const PROBE_EVERY_MS = 2_000

type MirrorMode = 'tick' | 'event' | 'urgent' | 'now'
/** 多久內同步過就不再做：計時器一分鐘一次；檔案變了至少隔 2 秒（app 一次會連寫好幾下）；用量快用完時至少隔 10 秒；按「現在同步」不等。 */
const MIRROR_GAP: Record<MirrorMode, number> = { tick: MIRROR_EVERY_MS - 5_000, event: PROBE_EVERY_MS, urgent: 10_000, now: 0 }

/** 開了同步、而且這台有桌面 app：自動同步與快速檢查都先問這個。 */
async function mirrorOn($: $): Promise<boolean> {
  const uses = await read($, usesAtom)
  const sy = await read($, syncAtom)
  const platform = await read($, platformAtom)
  return !!uses?.sync && sy.on && syncGroup(sy).length >= 2 && !!platform && platform !== 'other'
}

/** 一個檔現在的樣子（修改時間:大小）；不存在或讀不到是 'none'。 */
async function fileLook($: $, path: string): Promise<string> {
  try {
    const s = await $.fs.stat(path)
    return `${s.mtimeMs}:${s.size}`
  } catch {
    return 'none'
  }
}

/** $.store 的 mirrorProbe：路徑 → 上次同步開始時的樣子。認不得的形狀當成空的（等計時器那次重記）。 */
function probeFrom(x: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return out
  for (const [path, look] of Object.entries(x as Record<string, unknown>)) if (typeof look === 'string') out[path] = look
  return out
}

/**
 * 快速檢查：上次同步記下的檔（桌面 app 的 config.json、登入中帳號的封存清單）有一個變了，就馬上同步，不等計時器。
 * - 封存清單：app 封存、取消封存時改寫它（內容沒變就不寫，所以刪除一則沒封存的對話不一定會動到它）。
 * - config.json：app 換帳號是先登出再登入，登出那一刻就會改寫它，但裡面記的登入帳號要等新帳號登入才換；
 *   所以這時同步，方向還是舊帳號 → 新帳號，最後一刻的封存、刪除都帶得過去。平常 app 也會改寫它（一小時幾十次），多同步幾次無妨。
 * 記下的樣子放 $.store（跨對話共用），同一個變化只有先看到的那個對話去同步。
 */
async function probeMirror($: $): Promise<void> {
  if (mirroring || !(await mirrorOn($))) return
  const seen = probeFrom(await $.store.get('mirrorProbe'))
  for (const [path, look] of Object.entries(seen)) {
    if ((await fileLook($, path)) === look) continue
    await runMirror($, 'event')
    return
  }
}

/** 自動同步一次，結果記在 $.store（面板與提示看它）。沒開同步、這台沒有桌面 app 就什麼都不做。 */
async function runMirror($: $, mode: MirrorMode): Promise<void> {
  if (mirroring) return
  if (!(await mirrorOn($))) return
  const platform = await read($, platformAtom)
  if (!platform || platform === 'other') return
  const now = await $.clock.now()
  const last = await $.store.get('mirrorAt')
  if (typeof last === 'number' && now - last < MIRROR_GAP[mode]) return
  mirroring = true
  try {
    await $.store.set('mirrorAt', now)
    const status = await mirrorOnce($, platform, now)
    await $.store.set('mirror', status)
    await update($, mirrorAtom, () => status)
    // 多了或少了紀錄（也多了刪除備份）：面板上的資料夾與備份筆數跟著重讀；只是更新內容就不必
    if (status.created + status.deleted > 0 && (await read($, desktopAtom)) !== null) await ensureDesktop($, true)
  } finally {
    mirroring = false
  }
}

/** $.store 裡的同步記憶：認不得的形狀當成空的（最多換帳號時多寫一次，和沒有記憶一樣）。 */
function memoryFrom(x: unknown): MirrorMemory {
  const out: MirrorMemory = {}
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return out
  for (const [dir, files] of Object.entries(x as Record<string, unknown>)) {
    if (typeof files !== 'object' || files === null || Array.isArray(files)) continue
    const kept: Record<string, string> = {}
    for (const [name, sig] of Object.entries(files as Record<string, unknown>)) if (typeof sig === 'string') kept[name] = sig
    out[dir] = kept
  }
  return out
}

async function mirrorOnce($: $, platform: BraidPlatform, now: number): Promise<BraidMirror> {
  const base: BraidMirror = { at: now, active: null, to: null, toOrg: null, created: 0, updated: 0, deleted: 0, problem: null, detail: null, targets: [] }
  pathsCache ??= await desktopPaths(desktopIo($), await desktopEnv($), platform)
  if (!pathsCache) return { ...base, problem: 'no-desktop' }
  const sep = platform === 'windows' ? '\\' : '/'
  // 桌面 app 現在登入誰：app 換帳號當下就改 config.json 的這一欄
  const configPath = `${pathsCache.appData}${sep}config.json`
  // 快速檢查要看的檔：先記樣子再讀內容，讀完之後才變的，下一次檢查就看得到（見 probeMirror）
  const probe: Record<string, string> = { [configPath]: await fileLook($, configPath) }
  await $.store.set('mirrorProbe', probe)
  const readActive = async (): Promise<string | null> => {
    try {
      const cfg: unknown = JSON.parse(await $.fs.read(configPath))
      const v = typeof cfg === 'object' && cfg !== null ? (cfg as Record<string, unknown>).lastKnownAccountUuid : null
      return typeof v === 'string' && v ? v : null
    } catch {
      return null
    }
  }
  const active = await readActive()
  if (!active) return { ...base, problem: 'no-active' }
  const target = mirrorTargets(await read($, syncAtom), active, (await read($, switchAtom)).order)
  if (!target) return { ...base, active }
  let spec = null
  try {
    spec = parseSpec(await $.fs.read(`${$.plugin.root}/tool/spec.json`))
  } catch {
    spec = null
  }
  const first = target.to[0] ?? null
  if (!spec) return { ...base, active, to: first, problem: 'no-spec' }
  // 每個目標各一組：每寫一筆前重看一次，使用者在 app 換成「這個」目標帳號了就停（讀不到也停，寧可這次少同步幾筆）
  const ioFor = (to: string): MirrorIo => ({
    list: path => $.fs.list(path),
    read: path => $.fs.read(path),
    write: (path, text) => $.fs.write(path, text),
    // $.fs 沒有刪檔：用指令刪，刪完確認真的不見了（Windows 的 Remove-Item 失敗時結束碼也可能是 0）
    remove: async path => {
      await $.process.run(removeFile(platform, path), { timeoutMs: 15_000 })
      if (await $.fs.exists(path)) throw new Error(`刪不掉 ${path}`)
    },
    stillInactive: async () => {
      const now = await readActive()
      return now !== null && now !== to
    },
  })
  const root = `${pathsCache.appData}${sep}claude-code-sessions`
  const mine = (await read($, accountsAtom))[active]
  const probeIo = ioFor(first ?? active)
  const fromOrg = await orgDirOf(probeIo, root, sep, active, mine?.orgId ?? null, spec)
  if (fromOrg) {
    const archivedIndex = `${root}${sep}${active}${sep}${fromOrg}${sep}${spec.archivedIndex}`
    await $.store.set('mirrorProbe', { ...probe, [archivedIndex]: await fileLook($, archivedIndex) })
  }
  // 同步自己寫出去的檔記在 $.store（跨對話共用）：換帳號後不把它們原樣寫回去
  const memory = memoryFrom(await $.store.get('mirrorMemory'))
  const results: BraidMirrorTarget[] = []
  for (const to of target.to) {
    const one: BraidMirrorTarget = { to, toOrg: null, created: 0, updated: 0, deleted: 0, problem: null, detail: null }
    const io = ioFor(to)
    const toOrg = await orgDirOf(io, root, sep, to, null, spec)
    if (!toOrg) {
      results.push({ ...one, problem: 'no-target' })
      continue
    }
    if (!fromOrg) {
      results.push({ ...one, toOrg })
      continue
    }
    try {
      // 同步刪掉的側欄紀錄先原樣放這裡：braid-backups/sync-deleted/<帳號>/<組織>/local_<id>.json
      const bk = pathsCache.backups
      const trash = { dir: [bk.local, 'sync-deleted', to, toOrg].join(bk.sep), sep: bk.sep }
      const r = await mirrorSessions(io, spec, `${root}${sep}${active}${sep}${fromOrg}`, `${root}${sep}${to}${sep}${toOrg}`, sep, target.scope, trash, memory)
      results.push({ ...one, toOrg, created: r.created, updated: r.updated, deleted: r.deleted })
    } catch (err) {
      // 一個帳號寫不進去不擋其他帳號
      results.push({ ...one, toOrg, problem: 'failed', detail: err instanceof Error ? err.message : String(err) })
    }
    await $.store.set('mirrorMemory', memory)
  }
  return combineMirror({ at: now, active }, results)
}

// ── 清舊備份：同步刪掉的對話備份超過幾天、遷移工具的整份備份超過幾份就刪（使用者在面板選） ──

let pruning = false
const PRUNE_EVERY_MS = 6 * 3600_000

async function runPrune($: $, force = false): Promise<void> {
  if (pruning) return
  const platform = await read($, platformAtom)
  if (!platform || platform === 'other') return
  const now = await $.clock.now()
  const last = await $.store.get('pruneAt')
  if (!force && typeof last === 'number' && now - last < PRUNE_EVERY_MS) return
  pruning = true
  try {
    await $.store.set('pruneAt', now)
    pathsCache ??= await desktopPaths(desktopIo($), await desktopEnv($), platform)
    if (!pathsCache) return
    const keep = await read($, keepAtom)
    const io = desktopIo($)
    const bk = pathsCache.backups
    for (const path of expiredFiles(await listTrash(io, bk), keep.deletedDays, now)) await $.process.run(removeFile(platform, path), { timeoutMs: 15_000 })
    for (const name of extraToolBackups(await listToolBackups(io, bk), keep.toolCopies)) await $.process.run(removeToolBackup(platform, bk.local, name), { timeoutMs: 60_000 })
  } catch {
    // 清不掉下次再清；備份多留不會壞事
  } finally {
    pruning = false
  }
}

// ── braid 自己的新版 ──────────────────────────────────────────
// 官方的做法是在 /plugin 把 braid 這個 marketplace 打開自動更新（第三方預設關著，marketplace.json 也沒辦法替使用者打開）。
// 沒打開的人：這裡讀 GitHub 上的版本號，比裝的新就在面板上方提示，按一下照官方的兩步更新，再替使用者執行 /reload-plugins。

const MARKETPLACE = 'braid'
const LATEST_URL = 'https://raw.githubusercontent.com/MiskaWu/braid/main/mod/.claude-plugin/plugin.json'
const UPDATE_EVERY_MS = 12 * 3600_000
const UPDATE_COMMAND = `claude plugin marketplace update ${MARKETPLACE} && claude plugin update braid@${MARKETPLACE}`

const versionIn = (text: string): string | null => {
  try {
    const v: unknown = (JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>).version
    return typeof v === 'string' && v ? v : null
  } catch {
    return null
  }
}

/** 查有沒有新版；最多 12 小時查一次（查到的記在 $.store，其他對話也看得到）。有新版時，每個新版只跳一次提醒。 */
async function checkUpdate($: $): Promise<void> {
  let installed: string | null = null
  try {
    installed = versionIn(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))
  } catch {
    installed = null
  }
  const now = await $.clock.now()
  const checkedAt = await $.store.get('updateCheckAt')
  let latest = await $.store.get('updateLatest')
  if (typeof checkedAt !== 'number' || now - checkedAt >= UPDATE_EVERY_MS || typeof latest !== 'string') {
    await $.store.set('updateCheckAt', now)
    try {
      const r = await $.http.fetch(LATEST_URL)
      latest = r.ok ? versionIn(r.text) : null
    } catch {
      latest = null // 連不上、公司政策擋外連：不提示就好
    }
    if (typeof latest === 'string') await $.store.set('updateLatest', latest)
  }
  const found = typeof latest === 'string' ? latest : null
  await update($, updateAtom, u => ({ installed, latest: found, step: u?.step ?? 'idle', message: u?.message ?? null }))
  if (isNewer(found, installed) && (await $.store.get('updateToasted')) !== found) {
    await $.store.set('updateToasted', found)
    $.ui.toast(`braid 有新版 ${found}（你的是 ${installed}）。打開 /braid 按「更新並重新載入」。`)
  }
}

/** 照官方的兩步更新，再執行 /reload-plugins（等這個對話閒下來才跑）。 */
async function runUpdate($: $): Promise<void> {
  const set = (step: BraidUpdate['step'], message: string | null) => update($, updateAtom, u => (u ? { ...u, step, message } : u))
  await set('running', '更新中…')
  const platform = (await read($, platformAtom)) ?? 'other'
  const claude = await findClaude($, platform)
  if (!claude) {
    const missing = noClaudeText(platform, '沒辦法在這裡更新')
    await set('failed', `${missing.text}${missing.command}；或在 /plugin 裡更新 braid。`)
    return
  }
  for (const argv of [[claude, 'plugin', 'marketplace', 'update', MARKETPLACE], [claude, 'plugin', 'update', `braid@${MARKETPLACE}`]]) {
    try {
      const r = await $.process.run(argv, { timeoutMs: 180_000 })
      if (r.exitCode !== 0) {
        await set('failed', `更新失敗（${(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ') || `結束碼 ${r.exitCode}`}）。可以在終端機執行：${UPDATE_COMMAND}`)
        return
      }
    } catch (err) {
      await set('failed', `更新失敗（${err instanceof Error ? err.message : String(err)}）。可以在終端機執行：${UPDATE_COMMAND}`)
      return
    }
  }
  try {
    await $.command.run({ command: 'reload-plugins', args: '' })
    await set('idle', '已更新，重新載入中…')
  } catch {
    await set('idle', '已更新。請輸入 /reload-plugins 套用新版。')
  }
}

/** 面板最上面的新版提示。 */
function drawUpdate($: $, ui: UI, u: BraidUpdate | null) {
  const { Box, Text, Button } = ui
  if (!u) return null
  const has = isNewer(u.latest, u.installed)
  if (!has && !u.message) return null
  return (
    <Box key="upd" flexDirection="column" borderStyle="round" borderColor={u.step === 'failed' ? 'warning' : 'suggestion'} paddingX={1}>
      {has && (
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Text>
            <Text weight="semibold">{`braid 有新版 ${u.latest}`}</Text>
            <Text dimColor>{`（你的是 ${u.installed}）`}</Text>
          </Text>
          {u.step !== 'running' && <Button key="upd-go" label="更新並重新載入" variant="primary" onPress={() => runUpdate($)} />}
        </Box>
      )}
      {has && u.step !== 'running' && (
        <Text size="footnote" dimColor>
          也可以自己更新：在 /plugin 更新 braid，再執行 /reload-plugins。
        </Text>
      )}
      {u.message && (
        <Text size="footnote" color={u.step === 'failed' ? 'warning' : undefined} dimColor={u.step !== 'failed'}>
          {u.message}
        </Text>
      )}
    </Box>
  )
}

/** 同步對象的顯示名稱：沒當過目前帳號的桌面帳號，用它的組織去借 braid 新增帳號的名稱（nameOf）。 */
function mirrorName(accounts: Record<string, BraidAccount>, id: string, org: string | null): string {
  return mirrorLook(accounts, id, org).label
}

function mirrorLook(accounts: Record<string, BraidAccount>, id: string, org: string | null): { label: string; color: string } {
  return lookOf(accounts, id, org ? [{ account: id, org, sessions: 0, lastActivity: 0, folders: [], names: [], deleted: [] }] : [])
}

// ── 新增帳號 ────────────────────────────────────────────────

// 等結果檔的計時器；模組重新載入會丟掉，畫面看到還在等就重新開始等
let addTimer: { cancel: () => void } | null = null
const ADD_TIMEOUT_MS = 15 * 60_000

async function startAdd($: $): Promise<void> {
  const policy = (await $.settings.read({ source: 'policy' })) as Record<string, unknown>
  if (policy.forceLoginOrgUUID) {
    await update($, addAtom, () => ({
      step: 'blocked' as const,
      reason:
        '公司設定 Claude Code 只能用公司組織登入。新增帳號要先用瀏覽器登入另一個帳號，braid 不會走這條路繞過這個限制。要用其他帳號，請先跟 IT 確認。',
    }))
    return
  }
  const platform = (await read($, platformAtom)) ?? 'other'
  // 找不到就不開視窗：不要讓使用者準備好登入才在視窗裡看到失敗
  const claude = await findClaude($, platform)
  if (!claude) {
    await update($, addAtom, () => noClaudeAdd(platform))
    return
  }
  const id = newCredentialId(Math.random)
  const tmp = await tmpDir($, platform)
  const sep = platform === 'windows' ? '\\' : '/'
  const resultPath = `${tmp.replace(/[\\/]+$/, '')}${sep}braid-add-${id}.json`
  const plan = planTerminal(platform, $.plugin.root, { kind: 'add', credentialId: id, result: resultPath, claude }, tmp)
  const ran = await runPlan($, plan)
  if (ran === 'manual' && 'steps' in plan) {
    await $.ui.copy({ text: plan.manual ?? '' })
    await say($, `這台電腦開不了新視窗。請在另一個終端機執行（已複製）：${plan.manual}`)
  } else if (ran !== 'ok' && ran !== 'manual') {
    await update($, addAtom, () => ({ step: 'failed' as const, reason: `開不了登入視窗（${ran.error}）` }))
    return
  }
  const startedAt = await $.clock.now()
  await update($, addAtom, () => ({ step: 'waiting' as const, id, resultPath, startedAt }))
  pollAdd($, id, resultPath, startedAt)
}

function noClaudeAdd(platform: BraidPlatform): BraidAdd {
  const { text, command } = noClaudeText(platform, '新增帳號要用它開瀏覽器登入')
  return { step: 'failed', reason: text, command }
}

function pollAdd($: $, id: string, resultPath: string, startedAt: number): void {
  addTimer?.cancel()
  const timer = $.clock.every(1500, async () => {
    const add = await read($, addAtom)
    if (add?.step !== 'waiting' || add.id !== id) {
      timer.cancel()
      return
    }
    if (!(await $.fs.exists(resultPath))) {
      if ((await $.clock.now()) - startedAt > ADD_TIMEOUT_MS) {
        timer.cancel()
        await update($, addAtom, () => ({ step: 'failed' as const, reason: '等太久了，登入視窗沒有回報。可以再試一次。' }))
      }
      return
    }
    timer.cancel()
    addTimer = null
    let result: { ok?: unknown; backend?: unknown; reason?: unknown; orgId?: unknown } = {}
    try {
      result = JSON.parse((await $.fs.read(resultPath)).replace(/^\uFEFF/, '')) as typeof result
    } catch {
      result = { ok: false, reason: 'unreadable' }
    }
    try {
      await $.process.run(removeFile((await read($, platformAtom)) ?? 'other', resultPath), { timeoutMs: 15_000 })
    } catch {
      // 刪不掉也不擋：結果檔裡只有成功與否和組織，沒有憑證
    }
    const backends: readonly BraidCredential[] = ['keychain', 'secret-service', 'file', 'credman']
    const backend = backends.find(b => b === result.backend)
    if (result.ok === true && backend) {
      // 名稱欄留空、只當提示：沒填就用預設（併進既有帳號時沿用它原本的名稱），不會蓋掉使用者取過的名字
      await update($, addFormAtom, () => ({ label: '', email: '', org: '' }))
      await update($, addAtom, () => ({ step: 'confirm' as const, id, credential: backend, orgId: isOrgId(result.orgId) ? result.orgId : null }))
    } else if (result.reason === 'no-claude') {
      const platform = (await read($, platformAtom)) ?? 'other'
      await update($, addAtom, () => noClaudeAdd(platform))
    } else {
      const why = result.reason === 'canceled' ? '在登入視窗取消了。' : result.reason === 'store-failed' ? '憑證存不進鑰匙圈。' : '登入視窗沒有完成。'
      await update($, addAtom, () => ({ step: 'failed' as const, reason: `${why}可以再試一次。` }))
    }
  })
  addTimer = timer
}

async function finishAdd($: $): Promise<void> {
  const add = await read($, addAtom)
  if (add?.step !== 'confirm') return
  const form = await read($, addFormAtom)
  const accounts = await read($, accountsAtom)
  const current = await read($, currentAtom)
  // 組織：查得到就照查到的，查不到才用使用者選的
  const verdict = add.orgId ? classifyOrg(accounts, current, add.orgId) : null
  const email = form.email.trim() || null
  const orgId = add.orgId ?? (form.org || null)
  const orgName = orgId ? (Object.values(accounts).find(a => a.orgId === orgId)?.orgName ?? null) : null
  // 認得的帳號就把憑證掛上去；和目前帳號同組織時，使用者已經按了「確定是同組織的另一個帳號」，當成新的
  let same: BraidAccount | undefined
  if (verdict) same = verdict.kind === 'known' ? verdict.account : undefined
  else same = sameEmail(accounts, email)[0]
  const label = form.label.trim()
  let saved: BraidAccount
  if (same) {
    if (same.credentialId && same.credentialId !== add.id) await removeSecret($, same.credentialId)
    saved = {
      ...same,
      label: label || same.label,
      email: same.email ?? email,
      orgId: same.orgId ?? orgId,
      orgName: same.orgName ?? orgName,
      credential: add.credential,
      credentialId: add.id,
    }
  } else {
    const used = Object.values(accounts).map(a => a.color)
    saved = {
      id: add.id,
      email,
      orgId,
      orgName,
      label: label || defaultLabel({ email, orgName }, Object.values(accounts).map(a => a.label)),
      color: PALETTE.find(c => !used.includes(c)) ?? (PALETTE[0] as string),
      source: 'token',
      credential: add.credential,
      credentialId: add.id,
      usage: null,
      lastSeen: 0,
    }
  }
  await putAccount($, saved)
  await update($, addAtom, () => null)
  await say($, same ? `已更新「${saved.label}」的登入憑證。` : `已新增「${saved.label}」。要換過去就在桌面 app 登入它。`)
}

async function removeSecret($: $, credentialId: string): Promise<void> {
  const platform = (await read($, platformAtom)) ?? 'other'
  try {
    await $.process.run(secretDelete(platform, $.plugin.root, credentialId), { timeoutMs: 30_000 })
  } catch {
    // 刪不掉也不擋：帳號已經從清單拿掉，憑證留著不會被用到
  }
}

async function discardAdd($: $): Promise<void> {
  const add = await read($, addAtom)
  addTimer?.cancel()
  addTimer = null
  if (add?.step === 'confirm') await removeSecret($, add.id)
  await update($, addAtom, () => null)
}

async function forget($: $, id: string): Promise<void> {
  const account = (await read($, accountsAtom))[id]
  if (!account) return
  if (account.credentialId) await removeSecret($, account.credentialId)
  await dropAccount($, id)
  await putSwitch($, sw => ({ ...sw, order: sw.order.filter(x => x !== id) }))
  // 同步的帳號被移除：從同步拿掉、不再往它的資料夾寫；剩不到兩個就整組清掉、同步關掉（要再同步就到同步頁重新選）
  const before = await read($, syncAtom)
  const synced = before.pair.includes(id)
  const after = synced ? leaveSync(before, id) : before
  if (synced) await putSync($, () => after)
  const off = synced && after.pair.length === 0
  await update($, editingAtom, () => null)
  await say($, `已移除「${account.label}」${account.credentialId ? '，登入憑證也刪掉了' : ''}${off ? '；和它的自動同步也關掉了' : synced ? '；也不再同步到它，其他帳號照常同步' : ''}。`)
}

// ── 歸屬（依資料夾決定帳號）──────────────────────────────────

/** 這個對話的資料夾在歸屬表裡的判斷；認不出這個對話的帳號時是 null。 */
async function verdictHere($: $): Promise<Verdict | null> {
  const id = await read($, currentAtom)
  const accounts = await read($, accountsAtom)
  const current = id ? accounts[id] : undefined
  if (!current) return null
  const cwd = await $.session.cwd()
  return verdictFor(await read($, policyAtom), accounts, current, cwd)
}

// git 的最上層：同一個資料夾問一次就記著（輸入框上方每次重畫都會用到）
const gitTops = new Map<string, string | null>()

/** 這個對話的專案：git 的最上層（worktree 跟著它的專案），不是 git repo 就是資料夾本身。寫歸屬規則用它。 */
async function projectHere($: $): Promise<string> {
  const cwd = await $.session.cwd()
  if (!gitTops.has(cwd)) {
    let top: string | null = null
    try {
      const r = await $.process.run(['git', '-C', cwd, 'rev-parse', '--show-toplevel'], { timeoutMs: 5_000 })
      top = r.exitCode === 0 ? r.stdout.trim() || null : null
    } catch {
      top = null
    }
    gitTops.set(cwd, top)
  }
  return projectOf(gitTops.get(cwd) ?? cwd)
}

/**
 * 待發布的頁算哪個專案：符合的歸屬規則的資料夾，沒有規則就是 projectHere。
 * 同一個專案在不同子資料夾重送同一張頁，才會認成同一筆（2026-10-20：acme 底下兩個工作目錄各排了一筆）。
 */
async function pageKey($: $): Promise<string> {
  const rule = ruleFor(await read($, policyAtom), await $.session.cwd())
  return rule ? rule.folder : projectHere($)
}

/** 頁面清單與原始檔的資料夾：~/.claude/artifact-sources。 */
async function pagesRoot($: $): Promise<string | null> {
  const platform = await read($, platformAtom)
  const home = platform === 'windows' ? await $.env.get('USERPROFILE') : await $.env.get('HOME')
  if (!home) return null
  const sep = platform === 'windows' ? '\\' : '/'
  return [home, '.claude', 'artifact-sources'].join(sep)
}

async function readPages($: $): Promise<{ root: string; index: PageIndex } | null> {
  const root = await pagesRoot($)
  if (!root) return null
  let text: string | null = null
  try {
    text = await $.fs.read(`${root}/index.json`)
  } catch {
    text = null
  }
  return { root, index: parseIndex(text) }
}

async function writePages($: $, root: string, index: PageIndex): Promise<void> {
  await $.fs.write(`${root}/index.json`, serializeIndex(index))
  await refreshPages($, index)
}

/** 面板讀的頁面清單：最近的在前，只帶畫面要的欄位。 */
async function refreshPages($: $, given?: PageIndex): Promise<void> {
  const index = given ?? (await readPages($))?.index
  if (!index) return
  const list = [...index.pages].sort((a, b) => b.at - a.at).map(p => ({ id: p.id, title: p.title, project: p.project, owner: p.owner, url: p.url, status: p.status }))
  await update($, pagesAtom, () => ({ pending: index.pages.filter(p => p.status === 'pending').length, list }))
}

// braid 自己替使用者發布排隊的頁時，攔截的那一關要放行（發布的資料夾不一定是這個對話的資料夾）
const publishingNow = new Set<string>()

/** 新頁發布前比對歸屬：對得上照常發布並記下網址；對不上或還沒設定就在對話裡問使用者（askPage），照他選的做。 */
async function guardArtifact($: $, e: Record<string, unknown>, next: (e: never) => Promise<unknown>): Promise<unknown> {
  const input = e as Record<string, unknown>
  const filePath = typeof input.file_path === 'string' ? input.file_path : null
  if (!isNewPage(input) || (filePath && publishingNow.has(filePath))) return next(e as never)
  const accounts = await read($, accountsAtom)
  const here = await verdictHere($)
  const project = await pageKey($)
  const me = await read($, currentAtom)
  if (!here || here.kind === 'ok' || here.kind === 'any') return publishAndRecord($, e, next, { project, owner: here?.kind === 'ok' ? here.owner.id : me, html: null })

  // 擋下：在對話裡問使用者（決定只能來自他按的選項，Claude 放行不了）
  let html: string | null = null
  try {
    html = filePath ? await $.fs.read(filePath) : null
  } catch {
    html = null
  }
  const title = titleOf(input, html)
  const cur = me ? accounts[me] : undefined
  const owner = here.kind === 'mismatch' ? here.owner : null
  const name = project.split(/[\\/]/).filter(Boolean).pop() ?? project
  const others = cur && !owner ? orderedIds(accounts, (await read($, switchAtom)).order).map(id => accounts[id] as BraidAccount).filter(a => !sameSide(a, cur)) : []
  const q = cur
    ? pageQuestion({ title, name, me: cur, owner, others, canPublish: !(await read($, viaTokenAtom)) })
    : null
  const picked = q ? await askPage($, q) : ({ none: '認不出這個對話用的是哪個帳號' } as const)
  const queue = async (to: string | null, why: string) => {
    const saved = await queuePage($, input, filePath, html, { project, owner: to, by: me, title })
    const where = saved ? `原始檔存到 ${saved}，排進「待發布」。` : '原始檔沒存成，請之後再發布一次。'
    const who = to && accounts[to] ? accounts[to].label : null
    const how = who ? `等「${who}」登入的對話發布（那邊的輸入框上方會問）。` : '使用者可以在輸入框上方或 /braid →「歸屬」決定歸誰、再發布。'
    return { deny: `${why}「${title}」${where}${how}不要改用其他方式發布。` }
  }
  if ('choice' in picked) {
    const a = picked.choice.action
    if (a.kind === 'skip') return { deny: `使用者選了這次不發布「${title}」。不要再發布它，除非使用者再要求。` }
    if (a.kind === 'publish') return publishAndRecord($, e, next, { project, owner: me, html })
    if (a.kind === 'queue') return queue(owner?.id ?? null, owner ? '使用者選了排進待發布：' : '使用者選了先排著、之後再決定歸誰：')
    await putPolicy($, p => setRule(p, project, a.owner))
    if (a.publish) return publishAndRecord($, e, next, { project, owner: a.owner, html })
    return queue(a.owner, `使用者把「${name}」設定為歸「${accounts[a.owner]?.label ?? a.owner}」：`)
  }
  if ('text' in picked) {
    return queue(owner?.id ?? null, `使用者沒有選選項，而是回覆：「${picked.text}」。請照他的回覆處理；要發布就再呼叫一次 Artifact，braid 會再問他。這次先排著：`)
  }
  return queue(owner?.id ?? null, `沒有得到使用者的選擇（${picked.none}），先排著：`)
}

/**
 * 問使用者這張新頁怎麼處理：$.ui.ask（引擎自己的選擇框，出現在對話裡）。只有使用者按的選項算數，Claude 答不了它。
 * 關掉選擇框、這裡沒辦法問（-p）都會丟錯，當成沒選；在「其他」打的字原樣交回去。
 * mod 不能直接呼叫 AskUserQuestion 工具（引擎要求走 $.ui.ask），所以看不出選擇框是不是人不在時自己結束的：
 * 第一個選項一律是「先排著」（見 pages.ts 的 pageQuestion），被自動帶過也不會替使用者發布或改表。
 */
async function askPage($: $, q: { question: string; header: string; choices: PageChoice[] }): Promise<{ choice: PageChoice } | { text: string } | { none: string }> {
  let said: string
  try {
    said = (await $.ui.ask(q.question, { header: q.header, options: q.choices.map(c => c.label) })).trim()
  } catch {
    return { none: '選擇框被關掉了，或這裡沒辦法問' }
  }
  const choice = q.choices.find(c => c.label === said)
  if (choice) return { choice }
  return said ? { text: said } : { none: '使用者沒有回答' }
}

/** 照常發布並記下網址與歸屬；同一張頁先前排著的那筆一併記成已發布（不留待發布）。 */
async function publishAndRecord(
  $: $,
  e: Record<string, unknown>,
  next: (e: never) => Promise<unknown>,
  page: { project: string; owner: string | null; html: string | null },
): Promise<unknown> {
  const input = e as Record<string, unknown>
  const filePath = typeof input.file_path === 'string' ? input.file_path : null
  const result = (await next(e as never)) as { text?: string; isError?: boolean; deny?: string }
  const url = !result?.deny && !result?.isError ? urlIn(result?.text) : null
  if (!url) return result
  const pages = await readPages($)
  if (!pages) return result
  let html = page.html
  if (html === null && filePath) {
    try {
      html = await $.fs.read(filePath)
    } catch {
      html = null
    }
  }
  const title = titleOf(input, html)
  const me = await read($, currentAtom)
  const twin = pendingTwin(pages.index, page.project, title)
  const done = { status: 'published' as const, url, by: me, owner: page.owner, at: Date.now() }
  pages.index.pages = twin
    ? pages.index.pages.map(p => (p.id === twin.id ? { ...p, ...done } : p))
    : [...pages.index.pages, { id: `p${Date.now().toString(36)}`, title, project: page.project, source: null, input: {}, ...done }]
  await writePages($, pages.root, pages.index)
  return result
}

/** 排進待發布：存原始檔；同專案、同標題還在排的那筆就更新它，不另排一筆。回存到哪裡，存不成是 null。 */
async function queuePage(
  $: $,
  input: Record<string, unknown>,
  filePath: string | null,
  html: string | null,
  page: { project: string; owner: string | null; by: string | null; title: string },
): Promise<string | null> {
  const pages = await readPages($)
  if (!pages || !filePath || html === null) return null
  try {
    const twin = pendingTwin(pages.index, page.project, page.title)
    const id = twin?.id ?? `p${Date.now().toString(36)}`
    const saved = twin?.source ?? `${pages.root}/${projectSlug(page.project)}/${id}${/\.md$/i.test(filePath) ? '.md' : '.html'}`
    await $.fs.write(saved, html)
    const rest = Object.fromEntries(Object.entries(input).filter(([k]) => !['tool', 'tool_use_id', 'consent', 'file_path', 'action'].includes(k)))
    const entry = { id, title: page.title, project: page.project, source: saved, input: rest, owner: page.owner, by: page.by, status: 'pending' as const, url: null, at: Date.now() }
    pages.index.pages = twin ? pages.index.pages.map(p => (p.id === id ? entry : p)) : [...pages.index.pages, entry]
    await writePages($, pages.root, pages.index)
    return saved
  } catch {
    return null
  }
}

/** 替使用者發布一張排隊的頁（在這個對話的帳號底下）；發布成功回網址。 */
async function publishPending($: $, pageId: string): Promise<string | null> {
  const pages = await readPages($)
  const page = pages?.index.pages.find(p => p.id === pageId)
  if (!pages || !page?.source) return null
  publishingNow.add(page.source)
  try {
    const r = (await $.tool.call({ tool: 'Artifact', ...page.input, file_path: page.source, consent: `使用者在 braid 面板按了「發布」：${page.title}` } as never)) as {
      text?: string
      deny?: string
      isError?: boolean
    }
    const url = r.deny || r.isError ? null : urlIn(r.text)
    if (!url) {
      await say($, `發布失敗：${r.deny ?? r.text?.slice(0, 200) ?? '沒有回應'}`)
      return null
    }
    const fresh = (await readPages($))?.index ?? pages.index
    const me = await read($, currentAtom)
    await writePages($, pages.root, {
      ...fresh,
      pages: fresh.pages.map(p => (p.id === pageId ? { ...p, status: 'published' as const, url, by: me, at: Date.now() } : p)),
    })
    await say($, `已發布「${page.title}」：${url}`)
    return url
  } catch (err) {
    await say($, `發布失敗：${err instanceof Error ? err.message : String(err)}`)
    return null
  } finally {
    publishingNow.delete(page.source)
  }
}

/** 排著等這個帳號（或同一邊的帳號）發布的頁。braid 用一年期憑證開的視窗不給（官方只保證 /login 的對話能發布）；按過「之後再說」的這個對話不再列。 */
async function waitingHere($: $, cur: BraidAccount): Promise<{ id: string; title: string }[]> {
  if ((await read($, viaTokenAtom)) || (await read($, skipWaitingAtom))) return []
  const accounts = await read($, accountsAtom)
  return ((await read($, pagesAtom))?.list ?? []).filter(p => {
    const owner = p.owner && p.owner !== ANY ? accounts[p.owner] : undefined
    return p.status === 'pending' && !!owner && sameSide(owner, cur)
  })
}

/**
 * 輸入框上方要不要問「從其他帳號搬過來」：這個對話就是桌面 app 現在登入的帳號、還沒問過，而且別的帳號（同步夥伴除外）有對話還沒在這裡。
 * 桌面資料還沒讀進來就先不問（對話開始時在背景讀）。
 */
async function migrateNudge($: $, current: string): Promise<{ name: string; pending: number; more: number } | null> {
  const desktop = await read($, desktopAtom)
  if (!desktop || desktop.error || desktop.active !== current) return null
  if ((await read($, signInAtom))?.by !== 'desktop') return null // 搬的是桌面 app 的側欄，VS Code 與終端機的對話本來就不分帳號
  if ((await read($, migrateAskedAtom)).includes(current)) return null
  const uses = await read($, usesAtom)
  const sy = await read($, syncAtom)
  const sources = migrateSources(desktop.profiles, current, uses?.sync && sy.on ? partnersOf(sy, current) : [])
  const top = sources[0]
  if (!top) return null
  return { name: nameOf(await read($, accountsAtom), top.account, desktop.profiles), pending: top.pending, more: sources.length - 1 }
}

/** 這個資料夾還沒設定歸屬、又有新頁排著等它：輸入框上方要問歸誰。按過「之後再說」的這個對話不再問。 */
async function askHere($: $): Promise<{ project: string; name: string; pending: number } | null> {
  const here = await verdictHere($)
  if (here?.kind !== 'unset' && here?.kind !== 'lost') return null
  const project = await pageKey($)
  if ((await read($, skipAskAtom)) === project) return null
  const pending = ((await read($, pagesAtom))?.list ?? []).filter(p => p.status === 'pending' && p.project === project).length
  if (pending === 0) return null
  return { project, name: project.split(/[\\/]/).filter(Boolean).pop() ?? project, pending }
}

/**
 * 回答「這個資料夾歸誰」：寫回表；排在這個資料夾、還沒有歸屬的頁跟著歸過去。
 * 歸的是這個對話這一邊（或不分）就替使用者直接發布；歸別的帳號就留在待發布，等那個帳號發布。
 */
async function answerAsk($: $, project: string, owner: string): Promise<void> {
  await putPolicy($, p => setRule(p, project, owner))
  const pages = await readPages($)
  if (!pages) return
  const accounts = await read($, accountsAtom)
  const me = await read($, currentAtom)
  const cur = me ? accounts[me] : undefined
  const waiting = pages.index.pages.filter(p => p.status === 'pending' && p.project === project && !(p.owner && accounts[p.owner]))
  if (waiting.length === 0) return
  const pageOwner = owner === ANY ? me : owner
  const ids = new Set(waiting.map(p => p.id))
  await writePages($, pages.root, { ...pages.index, pages: pages.index.pages.map(p => (ids.has(p.id) ? { ...p, owner: pageOwner } : p)) })
  const target = owner === ANY ? cur : accounts[owner]
  if (!cur || !target || !sameSide(target, cur) || (await read($, viaTokenAtom))) {
    const who = accounts[owner]?.label ?? '歸屬帳號'
    $.ui.toast(`braid：${waiting.length} 張新頁排在待發布，要在「${who}」登入的對話打開 /braid →「歸屬」發布。`)
    return
  }
  const urls: string[] = []
  for (const p of waiting) {
    const url = await publishPending($, p.id)
    if (url) urls.push(url)
  }
  $.ui.toast(urls.length === waiting.length ? `braid：已發布 ${urls.join('、')}` : `braid：${waiting.length - urls.length} 張沒發布成，打開 /braid →「歸屬」看看。`)
}

async function dropPending($: $, pageId: string): Promise<void> {
  const pages = await readPages($)
  if (!pages) return
  await writePages($, pages.root, { ...pages.index, pages: pages.index.pages.map(p => (p.id === pageId ? { ...p, status: 'dropped' as const } : p)) })
}

/** 依 git 遠端擬歸屬表草稿：掃這個專案所在的資料夾（例如 ~/projects）底下每個專案。 */
async function buildDraft($: $): Promise<void> {
  const project = projectOf(await $.session.cwd())
  const parent = project.replace(/[\\/][^\\/]+$/, '')
  if (!parent || parent === project) return
  const remoteOf = async (dir: string): Promise<string | null> => {
    try {
      const r = await $.process.run(['git', '-C', dir, 'remote', 'get-url', 'origin'], { timeoutMs: 10_000 })
      return r.exitCode === 0 ? r.stdout.trim() || null : null
    } catch {
      return null
    }
  }
  const items: FolderRemotes[] = []
  let entries: { name: string; kind: string }[] = []
  try {
    entries = (await $.fs.list(parent)).filter(x => x.kind === 'dir' && !x.name.startsWith('.'))
  } catch {
    entries = []
  }
  for (const d of entries.slice(0, 60)) {
    const dir = `${parent}/${d.name}`
    const remote = await remoteOf(dir)
    const inner: (string | null)[] = []
    if (!remote) {
      let subs: { name: string; kind: string }[] = []
      try {
        subs = (await $.fs.list(dir)).filter(x => x.kind === 'dir' && !x.name.startsWith('.'))
      } catch {
        subs = []
      }
      for (const sub of subs.slice(0, 30)) inner.push(await remoteOf(`${dir}/${sub.name}`))
    }
    items.push({ folder: dir, remote, inner })
  }
  await update($, draftAtom, () => draftGroups(items))
}

async function snooze($: $, key: string): Promise<void> {
  await $.store.set('snooze', key)
  await update($, snoozeAtom, () => key)
}

// ── 輸入框上方的提示 ─────────────────────────────────────────
// 一次只說一則，依序是：用量快用完、新頁的歸屬、排著的頁、從其他帳號搬過來。這裡只決定要說什麼（band.ts 的 Notice）；
// 怎麼畫、佔幾列、怎麼和鏈上其他 mod 疊在一起，都在 AbovePrompt 的 hook 一處。

async function bandNotice($: $): Promise<Notice | null> {
  const uses = await read($, usesAtom)
  const accounts = await read($, accountsAtom)
  const current = await read($, currentAtom)
  const cur = current ? accounts[current] : undefined
  if (!cur) return null

  // 變數不能叫 h：JSX 編譯成全域的 h(...)，同名的區域變數會把它蓋掉
  const now = await $.clock.now()
  const sy = await read($, syncAtom)
  const m = await read($, mirrorAtom)
  // 桌面 app 的這個帳號有在自動同步：對話已經複製到這些帳號，在 app 換過去就能接著做
  const syncedTo = uses?.sync && sy.on ? syncedTargets(m, current) : []

  // 用量快用完：提醒在桌面 app 換成哪個帳號（braid 不替你換）。不看歸屬：歸屬只管新頁歸誰
  const by = switchByOf(await read($, signInAtom))
  const band = uses?.switch ? bandFor(accounts, current, await read($, liveAtom), await read($, switchAtom), now, await read($, snoozeAtom), by) : null
  if (band) {
    const reset = fmtReset(band.resetsAt, now, await read($, tzAtom))
    const head = band.kind === 'out' ? `${cur.label} ${WINDOW_NAMES[band.window]}用量用完了` : `${cur.label} ${WINDOW_NAMES[band.window]}用量 ${band.pct}%`
    // 建議換的帳號有同步到就說它；沒有建議（都到門檻了）才退回第一個同步到的；建議的帳號沒同步到就不說「已同步過去」
    const pick = band.next ? (syncedTo.includes(band.next.id) ? band.next.id : null) : (syncedTo[0] ?? null)
    const synced = by === 'desktop' && pick ? mirrorName(accounts, pick, m?.targets.find(t => t.to === pick)?.toOrg ?? null) : null
    const detail = by === 'login'
      ? `${band.next ? `用 /login 換成「${band.next.label}」` : '用 /login 換成另一個帳號'}就能接著做，這段對話不用搬。`
      : synced
      ? `在桌面 app 換成「${synced}」就能接著做，對話都已同步過去。`
      : band.next
        ? `可以在桌面 app 換成「${band.next.label}」${uses?.sync ? '' : '；在 braid 開啟同步，對話就會自動跟過去'}。`
        : band.elsewhere
          ? `「${band.elsewhere.label}」還沒在桌面 app 登入過：先在桌面 app 登入它，就能換過去。`
          : '沒有其他帳號可以換：在桌面 app 登入另一個帳號，braid 就會認得它。'
    return {
      tone: 'warning',
      text: `${head}${reset ? `，${reset} 重置` : ''}。`,
      detail,
      buttons: [
        ...(synced ? [] : [{ key: 'band-open', label: '打開 braid', dim: true, onPress: () => openPane($, uses?.sync ? 'sync' : 'switch') }]),
        { key: 'band-snooze', label: reset ? `${reset} 前別再提醒` : '先別提醒', dismiss: true, onPress: () => snooze($, band.snoozeKey) },
      ],
    }
  }

  // 有新頁被擋下、這個資料夾還沒設定歸屬：問歸誰。選的是這個對話這一邊（或不分）就直接發布排著的頁；
  // 沒有排著的頁就不問——歸屬只為頁面服務，不為了它打斷對話
  const ask = uses?.policy ? await askHere($) : null
  if (ask) {
    const owners = orderedIds(accounts, (await read($, switchAtom)).order)
    const viaToken = await read($, viaTokenAtom)
    const publishes = (id: string) => !viaToken && (id === ANY || (!!accounts[id] && sameSide(accounts[id] as BraidAccount, cur)))
    return {
      tone: 'suggestion',
      text: `「${ask.name}」有 ${ask.pending} 張新頁在等：這個資料夾歸哪個帳號？之後在這裡做的新頁都用它發布。`,
      buttons: [
        ...owners.map(id => {
          const label = accounts[id]?.label ?? id
          return { key: `ask-${id}`, label: publishes(id) ? `歸「${label}」並發布` : `歸「${label}」`, onPress: () => answerAsk($, ask.project, id) }
        }),
        { key: 'ask-any', label: publishes(ANY) ? '不分，直接發布' : '不分', dim: true, onPress: () => answerAsk($, ask.project, ANY) },
        { key: 'ask-later', label: '之後再說', dismiss: true, onPress: () => update($, skipAskAtom, () => ask.project) },
      ],
    }
  }

  // 有新頁排著等這個帳號（或同一邊的帳號）發布：在這裡就能發布，不用進面板
  const waiting = uses?.policy ? await waitingHere($, cur) : []
  const first = waiting[0]
  if (first) {
    const titles = waiting.slice(0, 2).map(p => `「${p.title}」`).join('、') + (waiting.length > 2 ? '…' : '')
    return {
      tone: 'suggestion',
      text: `有 ${waiting.length} 張新頁排著等「${cur.label}」發布：${titles}。`,
      buttons: [
        {
          key: 'wait-publish',
          label: waiting.length === 1 ? `發布「${first.title}」` : `全部發布（${waiting.length} 張）`,
          primary: true,
          onPress: async () => {
            const urls: string[] = []
            for (const p of waiting) {
              const url = await publishPending($, p.id)
              if (url) urls.push(url)
            }
            $.ui.toast(urls.length === waiting.length ? `braid：已發布 ${urls.join('、')}` : `braid：${waiting.length - urls.length} 張沒發布成，打開 /braid →「歸屬」看看。`)
          },
        },
        { key: 'wait-open', label: '到歸屬頁看看', dim: true, onPress: () => openPane($, 'policy') },
        { key: 'wait-later', label: '之後再說', dismiss: true, onPress: () => update($, skipWaitingAtom, () => true) },
      ],
    }
  }

  // 換帳號後舊帳號的對話不會跟過來：這個桌面 app 帳號第一次遇到「別的帳號有對話還沒在這裡」時問一次（按了就不再問）
  const nudge = await migrateNudge($, cur.id)
  if (nudge) {
    return {
      tone: 'suggestion',
      text: `這台電腦的「${nudge.name}」有 ${nudge.pending} 個對話還沒在這個帳號${nudge.more > 0 ? `（另外還有 ${nudge.more} 個帳號也有）` : ''}：換帳號後舊的對話不會自動跟過來。`,
      buttons: [
        {
          key: 'mig-nudge-open',
          label: '看看要搬什麼',
          primary: true,
          onPress: async () => {
            await markMigrateAsked($, cur.id)
            await openPane($, 'accounts')
          },
        },
        { key: 'mig-nudge-skip', label: '不用了', dismiss: true, onPress: () => markMigrateAsked($, cur.id) },
      ],
    }
  }
  return null
}

// ── 畫面：共用的小元件 ───────────────────────────────────────
// 每頁同一套層次：頁首（標題＋一句話）→ 區塊標題 → 內容；說明一律是小字淡色，帳號一律是色點＋名稱。

function pageHead(ui: UI, key: string, title: string, sub: string) {
  const { Box, Text } = ui
  return (
    <Box key={key} flexDirection="column">
      <Text size="title" weight="bold">
        {title}
      </Text>
      <Text size="footnote" dimColor>
        {sub}
      </Text>
    </Box>
  )
}

function sectionHead(ui: UI, key: string, title: string, sub?: string) {
  const { Box, Text } = ui
  return (
    <Box key={key} flexDirection="column">
      <Text size="heading" weight="semibold">
        {title}
      </Text>
      {sub ? (
        <Text size="footnote" dimColor>
          {sub}
        </Text>
      ) : null}
    </Box>
  )
}

function fine(ui: UI, text: string, key?: string) {
  const { Text } = ui
  return (
    <Text key={key} size="footnote" dimColor>
      {text}
    </Text>
  )
}

function chip(ui: UI, look: { label: string; color: string }) {
  const { Text } = ui
  return (
    <Text>
      <Text color={look.color}>●</Text> <Text weight="semibold">{look.label}</Text>
    </Text>
  )
}

const WHY_TEXT: Record<Why, string> = {
  ok: '可以換過去',
  elsewhere: '還沒在桌面 app 登入過',
  busy: '也快用完了',
}

const CREDENTIAL_TEXT: Record<BraidCredential, string> = {
  keychain: '鑰匙圈',
  'secret-service': '系統鑰匙圈',
  file: '只有你讀得到的檔案',
  credman: 'Windows 認證管理員',
}

function ago(ms: number): string {
  const min = Math.round(ms / 60_000)
  if (min < 1) return '剛剛'
  if (min < 60) return `${min} 分鐘前`
  const hours = Math.round(min / 60)
  if (hours < 48) return `${hours} 小時前`
  return `${Math.round(hours / 24)} 天前`
}

function dateOf(ms: number, tz: number): string {
  if (!ms) return ''
  const d = new Date(ms + tz * 60_000)
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`
}

function meterLine(ui: UI, key: string, name: string, w: BraidUsage['fiveHour'], color: string, width: number, now: number, tz: number) {
  const { Text } = ui
  const pct = effectivePct(w, now)
  if (pct === null || !w) return null
  const bar = meter(pct, width)
  const reset = fmtReset(w.resetsAt, now, tz)
  const hot = pct >= 90
  return (
    <Text key={key} wrap="truncate">
      {name.padEnd(5, ' ')} <Text color={hot ? 'warning' : color}>{bar.used}</Text>
      <Text dimColor>{bar.left}</Text> <Text bold>{`${pct}%`.padStart(4, ' ')}</Text>
      <Text dimColor>{reset ? `  ${reset} 重置` : ''}</Text>
    </Text>
  )
}

// ── 畫面：各分頁 ─────────────────────────────────────────────

async function drawOnboarding($: $, ui: UI) {
  const { Box, Text, Button } = ui
  const draft = await read($, draftUsesAtom)
  const uses = await read($, usesAtom)
  const options: { id: keyof BraidUses; title: string; desc: string }[] = [
    { id: 'switch', title: '用量快用完，提醒我換帳號', desc: '快到上限時提醒，告訴你在桌面 app 換成哪個帳號；開了同步，對話會跟過去。' },
    { id: 'sync', title: '兩個帳號一起用', desc: '桌面 app 的兩個帳號自動同步對話，換過去就能接著做。' },
    { id: 'policy', title: '新頁歸對帳號', desc: '依資料夾決定新頁（artifact）用哪個帳號發布；對話照常，不受影響。' },
  ]
  const { Svg } = ui
  const toggle = (id: keyof BraidUses) => update($, draftUsesAtom, d => ({ ...d, [id]: !d[id] }))
  return (
    <Box flexDirection="column" gap={1}>
      {pageHead(ui, 'ob-head', '你想用 braid 做什麼？', '可以複選；沒選的不會出現，之後按「用法」再改。帳號頁一定會有。')}
      {fine(ui, '換帳號了要把舊對話搬過來，不用選：帳號頁會列出還沒搬過來的帳號，搬一次就好。')}
      {options.map(o =>
        Svg ? (
          <Box key={`ob-${o.id}`} flexDirection="row" gap={2} alignItems="center" borderStyle="round" borderColor={draft[o.id] ? 'text' : undefined} paddingX={1} paddingY={1}>
            <Svg source={useIcon(o.id).source} alt={useIcon(o.id).alt} width={44} height={44} />
            <Box flexDirection="column" flexGrow={1}>
              <Text weight="semibold">{o.title}</Text>
              {fine(ui, o.desc)}
            </Box>
            <Button key={`use-${o.id}`} label={draft[o.id] ? '✓ 已選' : '選用'} variant={draft[o.id] ? 'primary' : undefined} onPress={() => toggle(o.id)} />
          </Box>
        ) : (
          <Box key={`ob-${o.id}`} flexDirection="column">
            <Button key={`use-${o.id}`} plain onPress={() => toggle(o.id)}>
              {draft[o.id] ? '[x] ' : '[ ] '}
              {o.title}
            </Button>
            <Text dimColor>{`    ${o.desc}`}</Text>
          </Box>
        ),
      )}
      <Box flexDirection="row" gap={1}>
        <Button
          key="use-save"
          label="開始"
          variant="primary"
          onPress={async () => {
            await putUses($, draft)
            await update($, editingAtom, () => null)
            await setTab($, draft.switch ? 'switch' : draft.sync ? 'sync' : draft.policy ? 'policy' : 'accounts')
            await refreshStatus($)
          }}
        />
        {uses !== null && <Button key="use-cancel" label="取消" onPress={() => update($, editingAtom, () => null)} />}
      </Box>
    </Box>
  )
}

async function drawAccounts($: $, ui: UI, width: number) {
  const { Box, Text, Button, Input, Select } = ui
  const accounts = await read($, accountsAtom)
  const current = await read($, currentAtom)
  const live = await read($, liveAtom)
  const editing = await read($, editingAtom)
  const tz = await read($, tzAtom)
  const now = await $.clock.now()
  const barWidth = Math.max(8, Math.min(24, width - 34))
  // 和這個對話的帳號一起自動同步：在桌面 app 換過去就能接著做
  const uses = await read($, usesAtom)
  const sy = await read($, syncAtom)
  const syncedWith = (id: string) => !!uses?.sync && sy.on && partnersOf(sy, current).includes(id)
  const sw = await read($, switchAtom)
  const signIn = await read($, signInAtom)
  const by = switchByOf(signIn)
  const { Svg } = ui

  const block = (a: BraidAccount, isCurrent: boolean) => {
    const usage = isCurrent ? (live ?? a.usage) : a.usage
    const editRow =
      editing === `edit:${a.id}` ? (
        <Box key={`edit-${a.id}`} flexDirection="column">
          <Input key={`label-${a.id}`} label="名稱" value={a.label} onSubmit={v => putAccount($, { ...a, label: v.trim() || a.label })} />
          <Select
            key={`color-${a.id}`}
            label="顏色"
            options={PALETTE.map(c => ({ value: c, label: COLOR_NAMES[c] ?? c }))}
            value={a.color}
            onSelect={v => putAccount($, { ...a, color: v })}
          />
          <Button key={`edit-done-${a.id}`} label="完成" onPress={() => update($, editingAtom, () => null)} />
        </Box>
      ) : editing === `forget:${a.id}` ? (
        <Box key={`forget-ask-${a.id}`} flexDirection="row" gap={1}>
          <Text color="warning">{`${a.credentialId ? '移除後登入憑證也會刪掉。' : '只是從清單拿掉。'}${sy.pair.includes(a.id) ? (syncGroup(sy).length > 2 ? '之後不再同步到它，其他帳號照常同步。' : '和它的自動同步也會關掉。') : ''}`}</Text>
          <Button key={`forget-yes-${a.id}`} label="確定移除" onPress={() => forget($, a.id)} />
          <Button key={`forget-no-${a.id}`} label="取消" onPress={() => update($, editingAtom, () => null)} />
        </Box>
      ) : (
        <Box key={`acts-${a.id}`} flexDirection="row" gap={1} flexWrap="wrap">
          <Button key={`edit-${a.id}`} label="改名稱與顏色" dimColor onPress={() => update($, editingAtom, () => `edit:${a.id}`)} />
          {!isCurrent && <Button key={`forget-${a.id}`} label="移除" dimColor onPress={() => update($, editingAtom, () => `forget:${a.id}`)} />}
        </Box>
      )
    const five = effectivePct(usage?.fiveHour ?? null, now)
    const seven = effectivePct(usage?.sevenDay ?? null, now)
    // 換帳號一律是使用者自己在桌面 app 換：同步中的說對話會跟過去，沒在 app 登入過的說要先登入
    const note = isCurrent
      ? null
      : by === 'login'
        ? { tone: 'good' as const, text: '用 /login 換成它就能用，這段對話不用搬' }
        : syncedWith(a.id)
        ? { tone: 'sync' as const, text: '在桌面 app 換成它就能接著做，對話會自動同步' }
        : a.source === 'desktop'
          ? { tone: 'good' as const, text: '在桌面 app 換成它就能用' }
          : { tone: 'none' as const, text: '還沒在桌面 app 登入過：先在桌面 app 登入它，才能換過去' }
    if (Svg) {
      const windows: Window[] = []
      const win = (label: string, w: BraidUsage['fiveHour']) => {
        const pct = effectivePct(w, now)
        if (pct === null || !w) return
        const reset = fmtReset(w.resetsAt, now, tz)
        windows.push({ label, pct, reset: reset ? `${reset} 重置` : null })
      }
      win('5 小時', usage?.fiveHour ?? null)
      win('7 天', usage?.sevenDay ?? null)
      const alerting = uses?.switch && sw.on
      const card = accountCard({
        label: a.label,
        color: a.color,
        tags: [...(isCurrent ? ['這個對話'] : []), ...(syncedWith(a.id) ? ['自動同步'] : [])],
        sub: [a.email, a.orgName].filter(Boolean).join(' · ') || null,
        windows,
        staleness: !isCurrent && usage ? `${ago(now - usage.at)}的數字` : null,
        thresholds: alerting ? [sw.fiveHour, sw.sevenDay] : [null, null],
        note,
        empty: isCurrent ? 'Claude 回覆一次之後就會有用量。' : '還沒有用量紀錄',
      })
      return (
        <Box key={`acc-${a.id}`} flexDirection="column" borderStyle="round" borderColor={isCurrent ? a.color : undefined} paddingX={1} paddingY={1}>
          <Svg source={card.source} alt={card.alt} />
          {editRow}
        </Box>
      )
    }
    return (
      <Box key={`acc-${a.id}`} flexDirection="column" borderStyle="round" borderColor={isCurrent ? a.color : undefined} paddingX={1}>
        <Text wrap="truncate">
          <Text color={a.color}>●</Text> <Text bold>{a.label}</Text>
          <Text dimColor>{a.orgName ? `  ${a.orgName}` : ''}</Text>
          {isCurrent ? <Text color="success">  這個對話在用</Text> : null}
        </Text>
        {a.email ? (
          <Text size="footnote" dimColor>
            {a.email}
          </Text>
        ) : null}
        {isCurrent ? (
          <Box flexDirection="column">
            {meterLine(ui, `m5-${a.id}`, '5 小時', usage?.fiveHour ?? null, a.color, barWidth, now, tz)}
            {meterLine(ui, `m7-${a.id}`, '7 天', usage?.sevenDay ?? null, a.color, barWidth, now, tz)}
            {!usage && <Text dimColor>Claude 回覆一次之後就會有用量。</Text>}
          </Box>
        ) : (
          <Text size="footnote" dimColor tabular>
            {usage ? `5 小時 ${five ?? '—'}% · 7 天 ${seven ?? '—'}%（${ago(now - usage.at)}的數字）` : '還沒有用量紀錄'}
          </Text>
        )}
        {note && (
          <Text size="footnote" dimColor>
            {note.text}
          </Text>
        )}
        {editRow}
      </Box>
    )
  }

  const cur = current ? accounts[current] : undefined
  const others = orderedIds(accounts, []).filter(id => id !== current).map(id => accounts[id] as BraidAccount)
  return (
    <Box flexDirection="column" gap={1}>
      {pageHead(
        ui,
        'acc-head',
        '帳號',
        by === 'login'
          ? '這台電腦認得的帳號與各自的用量。這個對話在 VS Code 或終端機：用 /login 換帳號，這段對話不用搬。'
          : '這台電腦認得的帳號與各自的用量。換帳號在桌面 app 自己換；開了同步，對話會跟過去。',
      )}
      {sectionHead(ui, 'acc-cur-head', '目前使用')}
      {cur ? block(cur, true) : <Text dimColor>認不出這個對話用的是哪個帳號。打 /braid 診斷 可以看是哪裡認不出來。</Text>}
      {signInText(signIn) && fine(ui, signInText(signIn) as string, 'acc-signin')}
      {sectionHead(ui, 'acc-other-head', '其他帳號')}
      {others.length === 0 && <Text dimColor>還沒有其他帳號。在桌面 app 用別的帳號開過對話、或按下面的按鈕新增，就會出現在這裡。</Text>}
      {others.map(a => block(a, false))}
      {await drawAdd($, ui)}
      {await drawMigrateHere($, ui)}
    </Box>
  )
}

/** 帳號頁「目前使用」下面那一行：這個對話的帳號是從哪裡來的。 */
function signInText(signIn: BraidSignIn | null): string | null {
  if (!signIn) return null
  if (signIn.by === 'desktop') return '這個對話用的是桌面 app 登入的帳號。'
  if (signIn.by === 'token') return '這個視窗是 braid 用一年期憑證開的。'
  if (signIn.by === 'cli') return `這個對話用的是 Claude Code 自己的登入（${signIn.file}）。`
  if (signIn.why === 'no-login') return `${signIn.file} 裡沒有登入資料：在這裡用 /login 登入過，braid 才認得出來。`
  if (signIn.why === 'unreadable') return `讀不到 ${signIn.file}。`
  return null
}

async function drawAdd($: $, ui: UI) {
  const { Box, Text, Button, Input, Select } = ui
  const add: BraidAdd | null = await read($, addAtom)
  if (add === null) return <Button key="add" label="＋ 新增帳號" onPress={() => startAdd($)} />
  if (add.step === 'blocked' || add.step === 'failed') {
    return (
      <Box key="add-msg" flexDirection="column">
        <Text color="warning">{add.reason}</Text>
        {add.step === 'failed' && add.command && <Text key="add-cmd">{add.command}</Text>}
        <Box flexDirection="row" gap={1}>
          {add.step === 'failed' && add.command && (
            <Button key="add-copy" label="複製安裝指令" onPress={() => $.ui.copy({ text: add.command ?? '' })} />
          )}
          {add.step === 'failed' && <Button key="add-retry" label="再試一次" onPress={() => startAdd($)} />}
          <Button key="add-close" label="知道了" onPress={() => update($, addAtom, () => null)} />
        </Box>
      </Box>
    )
  }
  if (add.step === 'waiting') {
    if (addTimer === null) pollAdd($, add.id, add.resultPath, add.startedAt)
    return (
      <Box key="add-wait" flexDirection="column">
        <Text>已開登入視窗：在那個視窗用瀏覽器登入要加的帳號，再把憑證貼進去。</Text>
        <Text dimColor>完成後這裡會自動往下一步。</Text>
        <Button key="add-cancel" label="取消" onPress={() => discardAdd($)} />
      </Box>
    )
  }
  const form = await read($, addFormAtom)
  const accounts = await read($, accountsAtom)
  const current = await read($, currentAtom)
  const verdict = add.orgId ? classifyOrg(accounts, current, add.orgId) : null
  const known = verdict?.kind === 'known' ? verdict.account : undefined
  const orgName = add.orgId ? (Object.values(accounts).find(a => a.orgId === add.orgId)?.orgName ?? null) : null
  const suggested = known ? known.label : defaultLabel({ email: form.email.trim() || null, orgName }, Object.values(accounts).map(a => a.label))
  const labelInput = (
    <Input
      key="add-label"
      label="名稱"
      value={form.label}
      placeholder={`沒填就叫「${suggested}」`}
      onInput={v => update($, addFormAtom, f => ({ ...f, label: v }))}
      onSubmit={v => update($, addFormAtom, f => ({ ...f, label: v }))}
    />
  )
  if (verdict?.kind === 'current-org') {
    // 多半就是目前這個帳號：預設是刪掉；真的是同組織的另一個帳號才另外確認
    const cur = current ? accounts[current] : undefined
    return (
      <Box key="add-form" flexDirection="column" borderStyle="round" paddingX={1}>
        <Text color="warning">{`這組憑證屬於目前帳號「${cur?.label ?? ''}」的組織${orgName ? `（${orgName}）` : ''}。`}</Text>
        <Text>你在這個組織只有一個帳號的話，它就是目前這個帳號，換成它不會多出用量。多半是瀏覽器剛好登著目前的帳號：到瀏覽器登出（或開無痕視窗）再新增一次。</Text>
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Button key="add-discard" label="不要了，刪掉這組憑證" variant="primary" onPress={() => discardAdd($)} />
          <Button key="add-save" label="確定是同組織的另一個帳號，加入" dimColor onPress={() => finishAdd($)} />
        </Box>
      </Box>
    )
  }
  const orgs = new Map<string, string>()
  for (const a of Object.values(accounts)) if (a.orgId) orgs.set(a.orgId, a.orgName ?? `${a.label} 的組織`)
  return (
    <Box key="add-form" flexDirection="column" borderStyle="round" paddingX={1}>
      <Text color="success">{`憑證已存好（${CREDENTIAL_TEXT[add.credential]}）。最後填一下：`}</Text>
      {known ? (
        <Text>{`看起來是已經認得的「${known.label}」（同一個組織）：按加入會更新它的登入憑證，不會多一筆。`}</Text>
      ) : add.orgId ? (
        <Text>這組憑證屬於另一個組織，不是目前帳號的。</Text>
      ) : (
        <Text color="warning">查不出這組憑證屬於哪個組織（連不上 Claude）。請自己確認登入的不是目前這個帳號。</Text>
      )}
      {labelInput}
      {!known && (
        <Input
          key="add-email"
          label="信箱（只用來顯示，可以空著）"
          value={form.email}
          onInput={v => update($, addFormAtom, f => ({ ...f, email: v }))}
          onSubmit={v => update($, addFormAtom, f => ({ ...f, email: v }))}
        />
      )}
      {!add.orgId && (
        <Box key="add-manual" flexDirection="column">
          <Select
            key="add-org"
            label="這個帳號屬於"
            options={[...[...orgs].map(([value, label]) => ({ value, label })), { value: '', label: '個人或其他組織' }]}
            value={form.org}
            onSelect={v => update($, addFormAtom, f => ({ ...f, org: v }))}
          />
          <Text dimColor>這裡由你說。信箱和桌面 app 登入過的帳號相同時，會直接併在一起。</Text>
        </Box>
      )}
      <Box flexDirection="row" gap={1}>
        <Button key="add-save" label="加入" variant="primary" onPress={() => finishAdd($)} />
        <Button key="add-discard" label="不要了" onPress={() => discardAdd($)} />
      </Box>
    </Box>
  )
}

// ── 一個一個加資料夾：同步頁（要同步的資料夾） ──

type PickerTarget = 'sync'
type PickerRow = { path: string; note: string }

async function changePicked($: $, target: PickerTarget, change: (list: string[]) => string[]): Promise<void> {
  if (target === 'sync') await putSync($, s => ({ ...s, folders: change(s.folders) }))
}

async function addPicked($: $, target: PickerTarget, text: string): Promise<void> {
  const path = normalizeFolder(text)
  if (path !== null) await changePicked($, target, list => (list.includes(path) ? list : [...list, path]))
}

/** 已加入的一列一列、各自可以移除；下面三種加法：這個對話的資料夾、從清單挑、輸入路徑。 */
function drawFolderPicker($: $, ui: UI, target: PickerTarget, view: { title: string; picked: PickerRow[]; choices: PickerRow[]; cwd: string; hint: string }) {
  const { Box, Text, Button, Input, Select } = ui
  const p = target === 'sync' ? 'sy' : 'sw'
  const has = (path: string) => insideAny(path, view.picked.map(r => r.path))
  return (
    <Box key={`${p}-picker`} flexDirection="column" gap={1}>
      <Box flexDirection="column">
        <Text bold>{`${view.title}（${view.picked.length}）`}</Text>
        {view.picked.length === 0 && <Text dimColor>還沒加入任何資料夾，用下面的方式加。</Text>}
        {view.picked.map(r => (
          <Box key={`${p}-row-${r.path}`} flexDirection="row" gap={1}>
            <Text wrap="truncate-start">
              {r.path} <Text dimColor>{r.note}</Text>
            </Text>
            <Button key={`${p}-del-${r.path}`} label="移除" dimColor onPress={() => changePicked($, target, list => list.filter(f => f !== r.path))} />
          </Box>
        ))}
      </Box>
      {!has(view.cwd) && <Button key={`${p}-add-here`} label={`＋ 加入這個對話的資料夾（${view.cwd}）`} onPress={() => addPicked($, target, view.cwd)} />}
      {view.choices.length > 0 && (
        <Select
          key={`${p}-add`}
          label="從清單加入"
          options={[{ value: '', label: `（還有 ${view.choices.length} 個資料夾可以加）` }, ...view.choices.map(r => ({ value: r.path, label: `${r.path}　${r.note}` }))]}
          value=""
          onSelect={v => addPicked($, target, v)}
        />
      )}
      <Input key={`${p}-add-path`} label="或輸入資料夾路徑" value="" placeholder="例如 /home/me/work/api，按 Enter 加入" onSubmit={v => addPicked($, target, v)} />
      <Text dimColor>{view.hint}</Text>
    </Box>
  )
}

async function drawSwitch($: $, ui: UI) {
  const { Box, Text, Button, Select } = ui
  const sw = await read($, switchAtom)
  const accounts = await read($, accountsAtom)
  const current = await read($, currentAtom)
  const platform = await read($, platformAtom)
  const now = await $.clock.now()
  const order = orderedIds(accounts, sw.order)
  const why = new Map(current ? candidates(accounts, current, sw, now, switchByOf(await read($, signInAtom))).map(c => [c.account.id, c.why]) : [])
  const { Svg } = ui
  const cur = current ? accounts[current] : undefined
  const liveNow = (await read($, liveAtom)) ?? cur?.usage ?? null
  return (
    <Box flexDirection="column" gap={1}>
      {pageHead(
        ui,
        'sw-head',
        '切換',
        switchByOf(await read($, signInAtom)) === 'login'
          ? '快用完時提醒你換成下一個帳號：在這裡用 /login 換，這段對話不用搬。'
          : '快用完時提醒你，在桌面 app 換成下一個帳號。',
      )}
      {Svg && cur ? (
        <Box key="sw-hero" borderStyle="round" paddingX={1} paddingY={1}>
          {(() => {
            const live = liveNow
            const windows: Window[] = [
              { label: '5 小時', pct: effectivePct(live?.fiveHour ?? null, now), reset: null },
              { label: '7 天', pct: effectivePct(live?.sevenDay ?? null, now), reset: null },
            ]
            const nextUp = order.map(id => accounts[id] as BraidAccount).find(a => a.id !== current && why.get(a.id) === 'ok')
            const hero = switchHero({
              account: { label: cur.label, color: cur.color },
              windows,
              thresholds: sw.on ? [sw.fiveHour, sw.sevenDay] : [null, null],
              next: nextUp ? { label: nextUp.label, color: nextUp.color, note: '可以換過去' } : null,
            })
            return <Svg source={hero.source} alt={hero.alt} />
          })()}
        </Box>
      ) : null}
      {sectionHead(ui, 'sw-alert-head', '提醒')}
      <Select
        key="sw-on"
        label="用量切換"
        options={[
          { value: 'on', label: '開' },
          { value: 'off', label: '關' },
        ]}
        value={sw.on ? 'on' : 'off'}
        onSelect={v => putSwitch($, s => ({ ...s, on: v === 'on' }))}
      />
      <Select
        key="sw-five"
        label="5 小時用量達到"
        options={FIVE_HOUR_CHOICES.map(n => ({ value: String(n), label: `${n}% 時提醒` }))}
        value={String(sw.fiveHour)}
        onSelect={v => putSwitch($, s => ({ ...s, fiveHour: Number(v) }))}
      />
      <Select
        key="sw-seven"
        label="7 天用量達到"
        options={[...SEVEN_DAY_CHOICES.map(n => ({ value: String(n), label: `${n}% 時提醒` })), { value: 'off', label: '不看 7 天' }]}
        value={sw.sevenDay === null ? 'off' : String(sw.sevenDay)}
        onSelect={v => putSwitch($, s => ({ ...s, sevenDay: v === 'off' ? null : Number(v) }))}
      />
      {sectionHead(ui, 'sw-order-head', '換帳號的順序', '提醒時建議由上往下第一個能換的。')}
      {order.length < 2 && <Text dimColor>要兩個以上的帳號才換得過去：在桌面 app 登入另一個帳號，braid 就會認得它。</Text>}
      {order.map((id, i) => {
        const a = accounts[id] as BraidAccount
        const note = id === current ? '這個對話在用' : WHY_TEXT[why.get(id) ?? 'ok']
        const w = why.get(id)
        const row = Svg
          ? rankRow({ rank: i + 1, label: a.label, color: a.color, status: { tone: id === current ? 'current' : w === 'ok' ? 'good' : w === 'busy' ? 'warn' : 'muted', text: note } })
          : null
        return (
          <Box key={`ord-${id}`} flexDirection="row" gap={1} alignItems="center">
            {row && Svg ? (
              <Svg source={row.source} alt={row.alt} />
            ) : (
            <Text wrap="truncate">
              {`${i + 1}. `}
              <Text color={a.color}>●</Text> <Text weight="semibold">{a.label}</Text> <Text dimColor>{note}</Text>
            </Text>
            )}
            {i > 0 && (
              <Button
                key={`up-${id}`}
                label="上移"
                dimColor
                onPress={() =>
                  putSwitch($, s => {
                    const next = orderedIds(accounts, s.order)
                    const at = next.indexOf(id)
                    if (at > 0) [next[at - 1], next[at]] = [next[at] as string, next[at - 1] as string]
                    return { ...s, order: next }
                  })
                }
              />
            )}
          </Box>
        )
      })}
    </Box>
  )
}

async function drawSync($: $, ui: UI) {
  const { Box, Text, Button, Select } = ui
  const help = await read($, helpAtom)
  const platform = await read($, platformAtom)
  if (platform === 'other') {
    return <Text>CLI 的對話不分帳號：換帳號後用 claude --resume 就看得到全部，不需要同步。同步是給桌面 app 的側欄用的。</Text>
  }
  const desktop = await read($, desktopAtom)
  if (desktop === null) return <Text dimColor>讀取桌面 app 的資料中…</Text>
  const sy = await read($, syncAtom)
  const accounts = await read($, accountsAtom)
  const current = await read($, currentAtom)
  if (switchByOf(await read($, signInAtom)) === 'login') {
    // 同步搬的是桌面 app 的側欄；這個對話的帳號是 VS Code 或終端機自己的登入，拿它來設定同步會配錯對
    return (
      <Box flexDirection="column" gap={1}>
        {pageHead(ui, 'sy-head', '同步', '同步是給桌面 app 的側欄用的。')}
        {fine(ui, '這個對話在 VS Code 或終端機：對話紀錄本來就不分帳號，用 /login 換帳號後這段對話還在，不需要同步。')}
        {fine(ui, '要設定桌面 app 兩個帳號的同步，請在桌面 app 的對話裡打開 braid。')}
        {drawMirrorStatus($, ui, sy, accounts, await read($, mirrorAtom), await $.clock.now())}
      </Box>
    )
  }
  const partners = partnersOf(sy, current)
  const partner = partners[0] ?? null
  const group = syncGroup(sy)
  const known = [...new Set([...desktop.profiles.map(p => p.account), ...Object.values(accounts).filter(a => a.source === 'desktop').map(a => a.id)])].filter(id => id !== current)
  // 還能再加進來一起同步的：這台認得、還不在組裡的桌面 app 帳號
  const more = known.filter(id => !group.includes(id))
  const rows = current && partner ? syncRows(desktop.profiles, current, partners, sy.folders) : []
  const cwd = await $.session.cwd()
  const label = (id: string) => nameOf(accounts, id, desktop.profiles)
  const request = syncRequest(sy, partner)
  const hint = group.length >= 2 && !partner ? `目前一起同步的是${group.map(id => `「${label(id)}」`).join('、')}，這個對話的帳號不在裡面。` : null
  // 組裡有任兩個帳號的組織不確定相同（braid 不認得、或組織不同）：全部同步會把個人專案也帶過去，要講清楚
  const orgs = (current ? [current, ...partners] : partners).map(id => accounts[id]?.orgId)
  const crossOrg = orgs.some(o => !o) || new Set(orgs).size > 1
  const byPath = new Map(rows.map(r => [r.path, r]))
  const counts = (path: string) => {
    const r = byPath.get(path)
    return r && r.mine + r.theirs.reduce((n, x) => n + x, 0) > 0 ? [`目前 ${r.mine}`, ...partners.map((id, i) => `${label(id)} ${r.theirs[i] ?? 0}`)].join(' · ') : partners.length > 1 ? '都還沒有對話' : '兩邊都還沒有對話'
  }
  const drawSyncAll = () => (
    <Box key="sy-all-box" flexDirection="column">
      {fine(ui, `共 ${new Set(desktop.profiles.filter(p => p.account === current || partners.includes(p.account)).flatMap(p => p.folders.map(f => f.path))).size} 個資料夾，之後新的也算。`)}
      {crossOrg && <Text color="warning">⚠ 不同組織：全部同步會讓個人與公司的對話互相帶過去。</Text>}
    </Box>
  )
  const drawSyncPicked = () =>
    drawFolderPicker($, ui, 'sync', {
      title: '要同步的資料夾',
      picked: sy.folders.map(path => ({ path, note: counts(path) })),
      choices: rows.filter(r => !insideAny(r.path, sy.folders)).map(r => ({ path: r.path, note: counts(r.path) })),
      cwd,
      hint: '挑一個資料夾，底下的子資料夾也一起同步。',
    })
  return (
    <Box flexDirection="column" gap={1}>
      {pageHead(ui, 'sy-head', '同步', '幾個帳號的側欄自動保持一致，額度用完換過去就能接著做。')}
      {drawMirrorStatus($, ui, sy, accounts, await read($, mirrorAtom), await $.clock.now())}

      {sectionHead(ui, 'sy-set-head', '設定')}
      <Select
        key="sy-on"
        label="同步"
        options={[
          { value: 'on', label: '開' },
          { value: 'off', label: '關' },
        ]}
        value={sy.on ? 'on' : 'off'}
        onSelect={v => putSync($, s => ({ ...s, on: v === 'on' }))}
      />
      {!current && fine(ui, '認不出這個對話用的是哪個帳號，請在桌面 app 的對話裡打開 braid。')}
      {current && !partner && (
        <Select
          key="sy-partner"
          label="和哪個帳號同步"
          options={[{ value: '', label: '（選一個）' }, ...known.map(id => ({ value: id, label: label(id) }))]}
          value=""
          onSelect={v => putSync($, s => ({ ...s, pair: v ? [current, v] : [] }))}
        />
      )}
      {hint && fine(ui, hint)}
      {current && hint && group.length < MAX_SYNC && <Button key="sy-join" label="＋ 把這個帳號也加進去" onPress={() => putSync($, s => joinSync(s, current, current))} />}
      {current && partner && (
        <Box key="sy-members" flexDirection="column">
          <Text weight="semibold">一起同步的帳號</Text>
          {fine(ui, `${label(current)}（這個對話）`, 'sy-member-self')}
          {partners.map(id => (
            <Box key={`sy-member-${id}`} flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
              <Text>{label(id)}</Text>
              <Button key={`sy-drop-${id}`} label="不再同步" plain dimColor onPress={() => putSync($, s => leaveSync(s, id))} />
            </Box>
          ))}
          {more.length > 0 && group.length < MAX_SYNC && (
            <Select
              key="sy-more"
              label="再加一個帳號"
              options={[{ value: '', label: '（選一個）' }, ...more.map(id => ({ value: id, label: label(id) }))]}
              value=""
              onSelect={v => (v ? putSync($, s => joinSync(s, current, v)) : undefined)}
            />
          )}
          {partners.length > 1 && fine(ui, '桌面 app 登入哪一個，就把它的對話複製到其他每一個；先寫「換帳號的順序」排在前面的。')}
        </Box>
      )}
      {partner && (
        <Box key="sy-scope-box" flexDirection="column" gap={1}>
          <Select
            key="sy-scope"
            label="同步範圍"
            options={[
              { value: 'all', label: '全部資料夾（建議，之後新出現的也算）' },
              { value: 'picked', label: '只同步我挑的資料夾' },
            ]}
            value={sy.all ? 'all' : 'picked'}
            onSelect={v => putSync($, s => ({ ...s, all: v === 'all' }))}
          />
          {sy.all ? drawSyncAll() : drawSyncPicked()}
        </Box>
      )}

      {partner && (
        <Box key="sy-env-box" flexDirection="column" gap={partners.length > 1 ? 1 : 0} borderStyle="round" paddingX={1}>
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
            <Box flexDirection="column" flexShrink={1}>
              <Text weight="semibold">已儲存的環境</Text>
              {fine(ui, '不自動同步：app 開著時寫不進去，帶過來時會請你先結束 Claude。')}
            </Box>
            {partners.length === 1 && request && <Button key="sy-env" label="帶過來…" onPress={async () => say($, await launchTool($, request))} />}
          </Box>
          {/* 三個以上：從哪個帳號帶，一個帳號一顆 */}
          {partners.length > 1 &&
            partners.map(id => {
              const request = syncRequest(sy, id)
              return request ? (
                <Box key={`sy-env-row-${id}`} flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
                  <Text>{`從「${label(id)}」`}</Text>
                  <Button key={`sy-env-${id}`} label="帶過來…" onPress={async () => say($, await launchTool($, request))} />
                </Box>
              ) : null
            })}
        </Box>
      )}

      {await drawBackups($, ui)}

      <Box key="sy-how" flexDirection="column">
        <Button key="sy-how-toggle" label={help === 'sync-how' ? '怎麼運作 ▾' : '怎麼運作 ▸'} plain dimColor onPress={() => update($, helpAtom, h => (h === 'sync-how' ? null : 'sync-how'))} />
        {help === 'sync-how' && (
          <Box flexDirection="column">
            {fine(ui, '・桌面 app 開著時，大約每分鐘把現在登入的帳號的對話複製到其他一起同步的帳號；封存、登出換帳號、用量快用完時再馬上同步一次。', 'how-1')}
            {fine(ui, '・只寫沒登入的帳號：app 換帳號時才會重讀，所以不用結束 Claude。', 'how-2')}
            {fine(ui, '・刪除也跟著走；刪掉之後又在另一邊用過的不刪。被刪的那筆先存到備份。', 'how-3')}
            {fine(ui, '・對話內容本來就是電腦上同一個檔，兩邊看到的是同一份。', 'how-4')}
          </Box>
        )}
      </Box>
    </Box>
  )
}

/** 同步頁最上面的狀態卡：開著沒、從哪個帳號複製到哪個（帳號顏色）、上次結果；沒做成就說為什麼。 */
function drawMirrorStatus($: $, ui: UI, sy: BraidSync, accounts: Record<string, BraidAccount>, m: BraidMirror | null, now: number) {
  const { Box, Text, Button } = ui
  const name = (id: string, org: string | null = null) => mirrorName(accounts, id, org)
  const card = (tone: 'success' | 'warning' | undefined, title: string, lines: (string | null)[], flow: boolean) => (
    <Box key="sy-status" flexDirection="column" borderStyle="round" borderColor={tone} paddingX={1}>
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
        <Text color={tone} weight="semibold">
          {title}
        </Text>
        {sy.on && syncGroup(sy).length >= 2 && <Button key="sy-now" label="現在同步" onPress={() => runMirror($, 'now')} />}
      </Box>
      {flow && m?.active && m.to ? (
        <Box key="sy-flow" flexDirection="row">
          <Text>
            {chip(ui, mirrorLook(accounts, m.active, null))}
            <Text dimColor>{'  →  '}</Text>
            {ok.map((t, i) => (
              <Text key={`sy-flow-${t.to}`}>
                {i > 0 ? <Text dimColor>{'、'}</Text> : null}
                {chip(ui, mirrorLook(accounts, t.to, t.toOrg))}
              </Text>
            ))}
          </Text>
        </Box>
      ) : null}
      {lines.filter((l): l is string => l !== null).map((l, i) => fine(ui, l, `sy-line-${i}`))}
    </Box>
  )
  const group = syncGroup(sy)
  if (!sy.on || group.length < 2) return card(undefined, '○ 沒開', ['打開下面的「同步」、選一個帳號，對話就會自動跟過去。'], false)
  if (!m) return card('success', '● 自動同步中', ['還沒同步過，馬上開始。'], false)
  const problemOf = (p: NonNullable<BraidMirror['problem']>, to: string | null, detail: string | null) =>
    ({
      'no-desktop': '找不到桌面 app 的資料夾。',
      'no-active': '讀不到桌面 app 現在登入哪個帳號。',
      'no-spec': '讀不到同步規則（tool/spec.json），請重新安裝 braid。',
      'no-target': `「${to ? name(to) : ''}」還沒在桌面 app 用過 Code 分頁：先在 app 登入它、開一個對話，之後才同步得過去。`,
      failed: `${to && group.length > 2 ? `同步到「${name(to)}」` : '上次同步'}失敗：${detail ?? '原因不明'}`,
    })[p]
  if (m.problem) return card('warning', '⚠ 沒同步成', [problemOf(m.problem, m.to, m.detail)], false)
  if (m.active && !group.includes(m.active)) return card(undefined, '○ 暫停', [`桌面 app 現在登入的是「${name(m.active)}」，不在一起同步的帳號裡，先不同步。`], false)
  if (!m.to) return card(undefined, '○ 暫停', [sy.all || sy.folders.length > 0 ? '等下一次同步。' : '還沒挑要同步的資料夾。'], false)
  const counts = [m.created && `新增 ${m.created}`, m.updated && `更新 ${m.updated}`, m.deleted && `刪除 ${m.deleted}`].filter((c): c is string => Boolean(c))
  // 三個以上時，有的帳號同步成、有的沒有：同步成的照常畫，沒成的另外一行說原因
  const ok = m.targets.filter(t => !t.problem)
  const missed = m.targets.filter(t => t.problem).map(t => problemOf(t.problem as NonNullable<BraidMirror['problem']>, t.to, t.detail))
  const toNames = ok.map(t => `「${name(t.to, t.toOrg)}」`).join('、')
  const { Svg } = ui
  if (Svg && m.active) {
    // 桌面版：兩個帳號之間編在一起的兩股線，同步中光點往右流；說明與按鈕照舊是文字與按鈕
    const from = mirrorLook(accounts, m.active, null)
    const to = mirrorLook(accounts, m.to, m.toOrg)
    const rest = ok.filter(t => t.to !== m.to).map(t => mirrorLook(accounts, t.to, t.toOrg).label)
    const last = `上次同步 ${ago(now - m.at)}：${counts.length > 0 ? counts.join('、') : '已經一樣了'}`
    const flow = syncFlow({
      tone: 'on',
      title: missed.length > 0 ? '自動同步中（有帳號沒同步成）' : '自動同步中',
      summary: `自動同步中：從「${from.label}」複製到${toNames || `「${to.label}」`}，換過去就看得到，不用結束 Claude；${last}${missed.length > 0 ? `。${missed.join(' ')}` : ''}`,
      from: { label: from.label, color: from.color, caption: 'app 登入中' },
      to: { label: to.label, color: to.color, caption: rest.length > 0 ? `還有 ${rest.length} 個帳號` : '換過去就看得到' },
      chips: [ago(now - m.at), ...(counts.length > 0 ? counts : ['已經一樣了'])],
      lines: [...(rest.length > 0 ? [`也同步到：${rest.join('、')}`] : []), ...missed],
    })
    return (
      <Box key="sy-status" flexDirection="column" borderStyle="round" borderColor={missed.length > 0 ? 'warning' : 'success'} paddingX={1} paddingY={1}>
        <Svg source={flow.source} alt={flow.alt} isInteractive />
        <Box flexDirection="row" marginTop={1}>
          <Button key="sy-now" label="現在同步" onPress={() => runMirror($, 'now')} />
        </Box>
      </Box>
    )
  }
  return card(
    missed.length > 0 ? 'warning' : 'success',
    missed.length > 0 ? '● 自動同步中（有帳號沒同步成）' : '● 自動同步中',
    [`對話會自動複製到${toNames || `「${name(m.to, m.toOrg)}」`}：換過去就看得到，不用結束 Claude。`, `上次同步 ${ago(now - m.at)}：${counts.length > 0 ? counts.join('、') : '已經一樣了'}`, ...missed],
    true,
  )
}

/** 備份：保留多久（使用者選）、現在有多少、整份備份可以還原。同步頁與遷移頁共用。 */
async function drawBackups($: $, ui: UI) {
  const { Box, Text, Button, Select } = ui
  const desktop = await read($, desktopAtom)
  if (!desktop || desktop.error) return null
  const keep = await read($, keepAtom)
  const help = await read($, helpAtom)
  const open = !ui.Svg || help === 'backup-keep'
  const tiles = ui.Svg
    ? backupTiles({
        trash: { count: desktop.trash.count, size: fmtBytes(desktop.trash.bytes), keep: keep.deletedDays === null ? '一直留著' : `留 ${keep.deletedDays} 天` },
        tool: { count: desktop.backups.length, keep: keep.toolCopies === null ? '全部留著' : `留最新 ${keep.toolCopies} 份` },
      })
    : null
  const Svg = ui.Svg
  return (
    <Box key="bk-box" flexDirection="column" gap={1}>
      {sectionHead(ui, 'bk-head', '備份', ui.Svg ? undefined : desktop.backupRoot ? `都放在 ${desktop.backupRoot}` : undefined)}
      {tiles && Svg ? <Svg source={tiles.source} alt={tiles.alt} /> : null}
      {ui.Svg && (
        <Button key="bk-keep-toggle" label={open ? '保留設定 ▾' : '保留設定 ▸'} plain dimColor onPress={() => update($, helpAtom, h => (h === 'backup-keep' ? null : 'backup-keep'))} />
      )}
      {open && desktop.backupRoot && ui.Svg ? fine(ui, `都放在 ${desktop.backupRoot}`) : null}
      {open && (
      <Box key="bk-days-box" flexDirection="column">
        <Select
          key="keep-days"
          label="同步刪掉的對話"
          options={[
            ...KEEP_DAYS_CHOICES.map(n => ({ value: String(n), label: n === DEFAULT_KEEP.deletedDays ? `留 ${n} 天（建議）` : `留 ${n} 天` })),
            { value: 'forever', label: '一直留著' },
          ]}
          value={keep.deletedDays === null ? 'forever' : String(keep.deletedDays)}
          onSelect={v => putKeep($, k => ({ ...k, deletedDays: v === 'forever' ? null : Number(v) }))}
        />
        {!ui.Svg && fine(ui, `目前 ${desktop.trash.count} 筆、${fmtBytes(desktop.trash.bytes)}。同步刪掉一段對話前，先把它的側欄紀錄存一份。`)}
      </Box>
      )}
      {open && (
      <Box key="bk-copies-box" flexDirection="column">
        <Select
          key="keep-copies"
          label="遷移與帶環境的整份備份"
          options={[
            ...KEEP_COPIES_CHOICES.map(n => ({ value: String(n), label: n === DEFAULT_KEEP.toolCopies ? `留最新 ${n} 份（建議）` : `留最新 ${n} 份` })),
            { value: 'all', label: '全部留著' },
          ]}
          value={keep.toolCopies === null ? 'all' : String(keep.toolCopies)}
          onSelect={v => putKeep($, k => ({ ...k, toolCopies: v === 'all' ? null : Number(v) }))}
        />
        {!ui.Svg && fine(ui, `目前 ${desktop.backups.length} 份。工具寫入前會整份備份一次；還原只拿掉那次搬進來的對話，之後新開的、用過的留著。`)}
      </Box>
      )}
      {desktop.backups.slice(0, 5).map(b => (
        <Box key={`bk-${b.name}`} flexDirection="row" gap={1} alignItems="center">
          <Text tabular>{backupLabel(b.name)}</Text>
          <Button key={`restore-${b.name}`} label="還原…" dimColor onPress={async () => say($, await launchTool($, { restore: b.dir }))} />
        </Box>
      ))}
    </Box>
  )
}

/** 路徑給人看：家目錄寫成 ~。 */
async function tilde($: $, path: string): Promise<string> {
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'))
  return home && path.startsWith(home) ? `~${path.slice(home.length)}` : path
}

async function drawPolicy($: $, ui: UI) {
  const { Box, Text, Button, Input, Select } = ui
  const accounts = await read($, accountsAtom)
  const current = await read($, currentAtom)
  const cur = current ? accounts[current] : undefined
  const policy = await read($, policyAtom)
  const cwd = await $.session.cwd()
  const project = await projectHere($)
  const here = await verdictHere($)
  const confirming = await read($, confirmingAtom)
  const ids = orderedIds(accounts, (await read($, switchAtom)).order)
  const ownerOptions = [...ids.map(id => ({ value: id, label: `歸「${accounts[id]?.label ?? id}」` })), { value: ANY, label: '不分（哪個帳號都可以）' }]
  const ownerName = (owner: string) => (owner === ANY ? '不分' : (accounts[owner]?.label ?? '已移除的帳號'))
  const rule = ruleFor(policy, cwd)
  const draft = await read($, draftAtom)
  const pages = await read($, pagesAtom)
  const newOwner = (await read($, newOwnerAtom)) ?? ids[0] ?? ANY
  const name = project.split(/[\\/]/).filter(Boolean).pop() ?? project

  let status: string
  let tone: 'success' | 'warning' | undefined
  if (!here || !cur) [status, tone] = ['認不出這個對話用的是哪個帳號。', 'warning']
  else if (here.kind === 'unset' || here.kind === 'lost') [status, tone] = [`「${name}」還沒設定歸哪個帳號：新頁會先排著，對話照常。`, 'warning']
  else if (here.kind === 'any') [status, tone] = [`「${name}」不分帳號：新頁直接發布。`, undefined]
  else if (here.kind === 'ok') [status, tone] = [`「${name}」歸「${here.owner.label}」，這個對話是「${cur.label}」：新頁直接發布。`, 'success']
  else [status, tone] = [`「${name}」歸「${here.owner.label}」：這個對話（「${cur.label}」）做的新頁先排著，等「${here.owner.label}」發布。對話照常。`, 'warning']

  const rows = await Promise.all(policy.rules.map(async r => ({ rule: r, shown: await tilde($, r.folder) })))
  const pendingList = (pages?.list ?? []).filter(p => p.status === 'pending')
  const published = (pages?.list ?? []).filter(p => p.status === 'published').slice(0, 5)
  const viaToken = await read($, viaTokenAtom)
  const mineSide = (owner: string | null) => !!owner && !!cur && owner !== ANY && !!accounts[owner] && sameSide(accounts[owner] as BraidAccount, cur)

  return (
    <Box flexDirection="column" gap={1}>
      {pageHead(ui, 'pol-head', '歸屬', '資料夾歸哪個帳號：在那裡做的新頁（artifact）就用那個帳號發布。對話不受影響。')}

      <Box key="pol-here" flexDirection="column" borderStyle="round" borderColor={tone} paddingX={1} paddingY={ui.Svg ? 1 : 0}>
        {ui.Svg && cur ? (
          (() => {
            const Svg = ui.Svg as NonNullable<UI['Svg']>
            const o = here && (here.kind === 'ok' || here.kind === 'mismatch') ? here.owner : null
            const hero = ownerHero({
              project: name,
              owner: o ? { label: o.label, color: o.color } : null,
              me: { label: cur.label, color: cur.color },
              state: here?.kind === 'ok' ? 'ok' : here?.kind === 'mismatch' ? 'mismatch' : here?.kind === 'any' ? 'any' : 'unset',
            })
            return <Svg source={hero.source} alt={hero.alt} />
          })()
        ) : (
          <Text weight="semibold">{`這裡：${await tilde($, project)}`}</Text>
        )}
        {(!ui.Svg || here?.kind === 'mismatch' || here?.kind === 'unset' || here?.kind === 'lost') && <Text color={tone}>{status}</Text>}
        <Select
          key="pol-here-owner"
          label="這個資料夾"
          options={[...(rule ? [] : [{ value: '', label: '（還沒設定）' }]), ...ownerOptions]}
          value={rule && rule.folder === project ? rule.owner : rule ? rule.owner : ''}
          onSelect={v => (v ? putPolicy($, p => setRule(p, project, v)) : undefined)}
        />
        {rule && rule.folder !== project ? fine(ui, `套用的是上層的規則：${rule.folder}`) : null}
      </Box>

      {sectionHead(ui, 'pol-rules-head', '歸屬表', '含子資料夾；多條符合時取最具體的那條。')}
      {rows.length === 0 && fine(ui, '還沒有規則。用上面設定這個資料夾，或用下面的「依 git 遠端快速設定」。')}
      {rows.map(({ rule: r, shown }) => (
        <Box key={`pol-row-${r.folder}`} flexDirection="row" gap={1} alignItems="center">
          <Select key={`pol-rule-${r.folder}`} label={shown} options={ownerOptions} value={r.owner} onSelect={v => putPolicy($, p => setRule(p, r.folder, v))} />
          <Button key={`pol-del-${r.folder}`} label="移除" dimColor onPress={() => putPolicy($, p => dropRule(p, r.folder))} />
        </Box>
      ))}
      <Box key="pol-add" flexDirection="column">
        <Select key="pol-new-owner" label="其他資料夾" options={ownerOptions} value={newOwner} onSelect={v => update($, newOwnerAtom, () => v)} />
        <Input key="pol-new-path" label="資料夾路徑" value="" placeholder="例如 /home/me/work，按 Enter 加入" onSubmit={v => (normalizeFolder(v) ? putPolicy($, p => setRule(p, normalizeFolder(v) as string, newOwner)) : undefined)} />
      </Box>

      {sectionHead(ui, 'pol-draft-head', '依 git 遠端快速設定', '掃描這個專案旁邊的資料夾，依 git 遠端分組，一組選一次。已經有規則的不會改。')}
      {!draft ? (
        <Button key="pol-scan" label={`掃描「${await tilde($, project.replace(/[\\/][^\\/]+$/, ''))}」`} onPress={() => buildDraft($)} />
      ) : (
        draft.map((g, i) => {
          const names = g.folders.map(f => f.split(/[\\/]/).pop() ?? f)
          const todo = g.folders.filter(f => !policy.rules.some(r => r.folder === f))
          return (
            <Box key={`pol-g-${i}`} flexDirection="column">
              <Text>
                <Text weight="semibold">{g.key ?? '沒有 git 遠端'}</Text>
                <Text dimColor>{`　${names.length} 個：${names.slice(0, 6).join('、')}${names.length > 6 ? '…' : ''}`}</Text>
              </Text>
              {todo.length === 0 ? (
                fine(ui, '都設定好了。')
              ) : g.key === null ? (
                fine(ui, '沒有遠端，分不出歸屬：請在上面逐一設定，或用「其他資料夾」加。')
              ) : (
                <Select
                  key={`pol-group-${i}`}
                  label={`這 ${todo.length} 個`}
                  options={[{ value: '', label: '（先不設）' }, ...ownerOptions]}
                  value=""
                  onSelect={v => (v ? putPolicy($, p => todo.reduce((acc, f) => setRule(acc, f, v), p)) : undefined)}
                />
              )}
            </Box>
          )
        })
      )}

      {sectionHead(ui, 'pol-pages-head', '待發布的頁', '歸屬對不上或還沒設定時，新頁先存在 ~/.claude/artifact-sources，等對的帳號發布。')}
      {pendingList.length === 0 && fine(ui, '沒有排隊的頁。')}
      {pendingList.map(p => {
        const mine = mineSide(p.owner)
        return (
          <Box key={`pg-${p.id}`} flexDirection="column" borderStyle="round" paddingX={1}>
            <Text weight="semibold">{p.title}</Text>
            {fine(ui, `${p.project.split(/[\\/]/).pop() ?? p.project} · ${p.owner ? `歸「${ownerName(p.owner)}」` : '歸屬還沒設定'}`)}
            <Box flexDirection="row" gap={1} flexWrap="wrap">
              {mine && !viaToken && <Button key={`pg-pub-${p.id}`} label="發布" variant="primary" onPress={() => publishPending($, p.id)} />}
              {!mine &&
                !viaToken &&
                cur &&
                (confirming === `pub:${p.id}` ? (
                  <Button key={`pg-mine-yes-${p.id}`} label={`確定歸「${cur.label}」並發布`} onPress={() => publishPending($, p.id)} />
                ) : (
                  <Button key={`pg-mine-${p.id}`} label={`就用「${cur.label}」發布…`} dimColor onPress={() => update($, confirmingAtom, () => `pub:${p.id}`)} />
                ))}
              <Button key={`pg-drop-${p.id}`} label="丟掉" dimColor onPress={() => dropPending($, p.id)} />
            </Box>
            {viaToken
              ? fine(ui, '這個視窗用 braid 的一年期憑證，官方只保證 /login 的對話能發布：請在那個帳號 /login 的對話（例如桌面 app 換成它）打開這頁按「發布」。')
              : !mine && p.owner && accounts[p.owner]
                ? fine(ui, `要歸「${ownerName(p.owner)}」：在它 /login 的對話（例如桌面 app 換成它）打開這頁按「發布」。`)
                : null}
          </Box>
        )
      })}
      {published.length > 0 && sectionHead(ui, 'pol-pub-head', '最近發布的頁')}
      {published.map(p => (
        <Text key={`pd-${p.id}`}>
          {p.title}
          <Text dimColor>{`　歸「${p.owner ? ownerName(p.owner) : '?'}」　${p.url ?? ''}`}</Text>
        </Text>
      ))}
    </Box>
  )
}

/**
 * 帳號頁的「從其他帳號搬過來」：遷移是一次性的動作，不是常駐的用法。只列還有對話沒在目標帳號（桌面 app 現在登入的帳號）的帳號，
 * 搬完就不再列；同步夥伴不列（同步會把對話帶過來）。有遷移工具的備份時，備份與還原也放這裡（同步頁也有一份）。
 */
async function drawMigrateHere($: $, ui: UI) {
  const { Box, Text, Button } = ui
  if ((await read($, platformAtom)) === 'other') return null
  const desktop = await read($, desktopAtom)
  if (!desktop || desktop.error) return null
  const accounts = await read($, accountsAtom)
  const uses = await read($, usesAtom)
  const sy = await read($, syncAtom)
  const tz = await read($, tzAtom)
  const partners = uses?.sync && sy.on ? partnersOf(sy, desktop.active) : []
  const sources = migrateSources(desktop.profiles, desktop.active, partners)
  const waiting = migrateSources(desktop.profiles, desktop.active).filter(x => partners.includes(x.account)).map(x => x.account)
  const partnerWaiting = waiting.length > 0
  if (sources.length === 0 && !partnerWaiting && desktop.backups.length === 0) return null
  const target = desktop.active ? nameOf(accounts, desktop.active, desktop.profiles) : null
  return (
    <Box key="mig-box" flexDirection="column" gap={1}>
      {(sources.length > 0 || partnerWaiting) &&
        sectionHead(ui, 'mig-head', '從其他帳號搬過來', `換帳號後，舊帳號的對話與環境不會跟過來。這裡複製到${target ? `「${target}」` : '桌面 app 現在登入的帳號'}，搬一次就好。`)}
      {sources.map(x => (
        <Box key={`src-${x.account}-${x.org}`} flexDirection="column" borderStyle="round" paddingX={1}>
          <Text>
            <Text bold>{nameOf(accounts, x.account, desktop.profiles)}</Text>
            <Text dimColor>{x.lastActivity ? `  最近 ${dateOf(x.lastActivity, tz)}` : ''}</Text>
          </Text>
          <Text>{`還有 ${x.pending} 個對話沒搬過來`}</Text>
          <Box flexDirection="row" gap={1}>
            <Button key={`mig-dry-${x.account}-${x.org}`} label="試跑" onPress={async () => say($, await launchTool($, { dryRun: true, from: x.account }))} />
            <Button key={`mig-run-${x.account}-${x.org}`} label="搬過來…" variant="primary" onPress={async () => say($, await launchTool($, { from: x.account }))} />
          </Box>
        </Box>
      ))}
      {sources.length > 0 && fine(ui, '開始之後：勾選要搬的資料夾與環境 → 結束 Claude（系統匣或選單列）→ 確認信箱、輸入 Y → 搬完問你要不要重開。')}
      {partnerWaiting
        ? fine(ui, `${[...new Set(waiting)].map(id => `「${nameOf(accounts, id, desktop.profiles)}」`).join('、')}和這個帳號在同步，對話會自動跟過來，不用搬；已儲存的環境在「同步」頁按「帶過來…」。`)
        : null}
      {desktop.backups.length > 0 ? await drawBackups($, ui) : null}
    </Box>
  )
}

// ── 註冊 ────────────────────────────────────────────────────

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'braid',
      description: 'Claude 帳號工具：打開面板管理帳號、用量切換、同步；migrate＝桌面 app 換帳號後把舊對話搬過來',
      argumentHint: '[帳號|切換|同步|診斷|migrate [試跑]]',
    })
    // $.state 在外掛更新、重新載入後還留著上一版寫的值。從磁碟讀來的暫存一律丟掉重讀，
    // 不然新版讀到舊版的形狀（例如 0.3.1 的桌面資料沒有 trash）畫面就壞了（0.3.2 更新後面板空白）
    await update($, desktopAtom, () => null)
    await update($, updateAtom, () => null) // 更新提示也從頭來：載入新版之後由 checkUpdate 重新判斷
    // 這個對話裡的一次性狀態（等確認的、按過之後再說的）與讀進來的清單，重新載入時從頭來
    await update($, confirmingAtom, () => null)
    await update($, skipAskAtom, () => null)
    await update($, skipWaitingAtom, () => false)
    await update($, draftAtom, () => null)
    await update($, pagesAtom, () => null)
    const platform = await detectPlatform($)
    await update($, platformAtom, () => platform)
    const tz = await localTz($, platform)
    await update($, tzAtom, () => tz)
    await loadStore($)
    // CLI 自己 /login 的帳號（~/.claude.json）：加進帳號清單（換帳號由使用者自己在桌面 app 或終端機做）
    const login = await cliLoginSeen($, platform)
    // 已經認得的帳號不動（同一個帳號也是桌面 app 的帳號時，來源要留「桌面」）；沒見過的才加進清單
    const knownAccounts = await read($, accountsAtom)
    if (login && !knownAccounts[login.id]) await putAccount($, upsertSeen(knownAccounts, login, await $.clock.now()))
    const uses = await read($, usesAtom)
    // 排著的頁也重讀：這個資料夾有頁在等歸屬時，輸入框上方才問得到
    if (uses?.policy) $.clock.after(1, () => refreshPages($))
    const { seen, signIn } = await seenNow($, platform)
    await update($, viaTokenAtom, () => seen?.source === 'token')
    await update($, signInAtom, () => signIn)
    if (seen) {
      const accounts = await read($, accountsAtom)
      // 先前用 braid 新增憑證的同一個帳號（tok-…，信箱相同）：併成一筆，憑證掛到認出來的帳號上
      const { account, absorbed } = absorbTokenTwin(accounts, upsertSeen(accounts, seen, await $.clock.now()))
      if (absorbed) {
        const twin = accounts[absorbed]
        await dropAccount($, absorbed)
        if (twin?.credentialId && twin.credentialId !== account.credentialId) await removeSecret($, twin.credentialId)
        await putSwitch($, s => ({ ...s, order: s.order.map(id => (id === absorbed ? account.id : id)) }))
      }
      await putAccount($, account)
      await update($, currentAtom, () => account.id)
    }
    // 上面丟掉的桌面資料在背景重讀：開了同步、或這個桌面 app 帳號還沒問過「要不要從其他帳號搬過來」
    const askMigrate = seen?.source === 'desktop' && !(await read($, migrateAskedAtom)).includes(seen.id)
    if (uses?.sync || askMigrate) $.clock.after(1, () => ensureDesktop($))
    // 自動同步：開始後先做一次，之後每分鐘一次（沒開同步時 runMirror 直接回來）
    mirrorTimer?.cancel()
    mirrorTimer = $.clock.every(MIRROR_EVERY_MS, async () => {
      await runMirror($, 'tick')
      await runPrune($)
    })
    $.clock.after(3_000, async () => {
      await runMirror($, 'tick')
      await runPrune($)
    })
    // 封存、刪除、換帳號：檔一變就同步，不等上面的一分鐘（見 probeMirror）
    probeTimer?.cancel()
    probeTimer = $.clock.every(PROBE_EVERY_MS, () => probeMirror($))
    $.clock.after(5_000, () => checkUpdate($))
    try {
      await onUsage($, (await $.session.usage()).rateLimits)
    } catch {
      // 還沒有用量
    }
    await refreshStatus($)
    return started
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) await onUsage($, e.rateLimits)
    return next(e)
  })

  on('command.run', { command: 'braid' }, async ($, e) => {
    const { action, word, rest } = parseCommand(e.args)
    if (!word) {
      await openPane($)
      return { text: '已打開 braid 面板。' }
    }
    if (!action) return { text: help(`沒有「${word}」這個動作。`) }
    switch (action.name) {
      case 'migrate':
        return { text: await migrate($, rest) }
      case 'diagnose':
        return { text: await diagnose($) }
      case 'accounts':
      case 'switch':
      case 'sync':
      case 'policy':
        await openPane($, action.name)
        return { text: '已打開 braid 面板。' }
    }
  })

  // ── 發布新頁前比對歸屬（開了「歸屬」才管）。判斷出錯時寧可不發布：頁面歸錯帳號事後不能轉移 ──
  on('tool.call', { tool: 'Artifact' }, async ($, e, next) => {
    if (!(await read($, usesAtom))?.policy) return next(e)
    return (await guardArtifact($, e as unknown as Record<string, unknown>, next as never)) as never
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'braid 判斷這張頁該歸哪個帳號時出錯，先不發布。請打開 /braid →「歸屬」看看，或在「用法」關掉「歸屬」。' }))

  // ── 輸入框上方：braid 的一則提示（bandNotice）疊在鏈上其他 mod 畫的上面 ──
  // 這一塊所有 mod 共用，引擎只畫最外層回的那棵樹，而 braid 裝在最前面、是最外層：只疊、不佔（band.ts 開頭）。
  // 先叫 next，往下傳的 maxRows 扣掉自己佔的列數，再把自己的放在上面；問卷佔著、沒東西要說、連一列都沒有就整個讓路。
  // braid 不攔 ui.scroll：和別人共用時整條由引擎捲，別人的內容才捲得到。
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const notice = await bandNotice($)
    const layout = notice ? noticeLayout(notice, e.props.bodyColumns, e.props.maxRows) : null
    if (!notice || !layout) return next(e)
    const below = await next({ ...e, props: { ...e.props, maxRows: Math.max(0, e.props.maxRows - layout.rows) } })
    const { Box, Text, Button } = $.ui.resolve(e)
    const buttons = layout.buttons.map(b => (
      <Button
        key={b.key}
        label={b.label}
        onPress={b.onPress}
        {...(b.primary ? { variant: 'primary' as const } : {})}
        {...(b.dim ? { dimColor: true } : {})}
        {...(b.dismiss ? { role: 'dismiss' as const } : {})}
      />
    ))
    const tag = (
      <Text color={notice.tone} bold>
        braid
      </Text>
    )
    // 列數很緊時收成一列：字截斷、補充不畫、只留第一顆按鈕和關掉的那顆
    const mine = layout.compact ? (
      <Box flexDirection="row" gap={1}>
        <Box flexGrow={1} flexShrink={1}>
          <Text wrap="truncate-end">
            {tag}
            {' '}
            {notice.text}
          </Text>
        </Box>
        {buttons}
      </Box>
    ) : (
      <Box flexDirection="column">
        <Text wrap="wrap">
          {tag}
          {' '}
          {notice.text}
          {notice.detail ? <Text dimColor>{notice.detail}</Text> : ''}
        </Text>
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          {buttons}
        </Box>
      </Box>
    )
    return (
      <Box flexDirection="column">
        {mine}
        {below}
      </Box>
    )
  })

  // ── 輸入框下方那行：桌面版在 app 自己的提示旁邊接一條迷你量表（終端機照舊，用狀態列的文字） ──
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    if (e.surface !== 'desktop') return next(e)
    const uses = await read($, usesAtom)
    const id = await read($, currentAtom)
    const live = await read($, liveAtom)
    const account = id ? (await read($, accountsAtom))[id] : undefined
    if (!uses?.switch || !account || !live) return next(e)
    const now = await $.clock.now()
    const windows: Window[] = []
    for (const [label, w] of [['5 小時', live.fiveHour], ['7 天', live.sevenDay]] as const) {
      const pct = effectivePct(w, now)
      if (pct !== null) windows.push({ label, pct, reset: null })
    }
    if (windows.length === 0) return next(e)
    const sw = await read($, switchAtom)
    const strip = usageStrip({ label: account.label, color: account.color, windows, thresholds: sw.on ? [sw.fiveHour, sw.sevenDay] : [null, null] })
    const engine = await next(e)
    const { Box, Svg } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" gap={2} alignItems="center">
        {engine}
        <Svg source={strip.source} alt={strip.alt} />
      </Box>
    )
  })

  // ── 面板 ──
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    if (e.surface === 'mobile') {
      const { Box, Text } = $.ui.resolve(e)
      const accounts = await read($, accountsAtom)
      const current = await read($, currentAtom)
      return (
        <Box flexDirection="column">
          <Text>{current ? `目前：${nameOf(accounts, current)}` : '認不出目前的帳號'}</Text>
          <Text dimColor>braid 的設定請在電腦上改。</Text>
        </Box>
      )
    }
    const table = $.ui.resolve(e) as unknown as UI
    // 終端機的元件表也有 Svg（畫成一塊空白），只有桌面 app 與手機真的畫得出圖：看畫在哪裡，不看表裡有沒有
    const ui: UI = { ...table, Svg: e.surface === 'terminal' ? undefined : table.Svg }
    const { Box, Text, Button } = ui
    const uses = await read($, usesAtom)
    const editing = await read($, editingAtom)
    if (uses === null || editing === 'uses') return drawOnboarding($, ui)

    const tabs: { id: BraidTab; label: string }[] = [
      { id: 'accounts', label: '帳號' },
      ...(uses.switch ? [{ id: 'switch' as const, label: '切換' }] : []),
      ...(uses.sync ? [{ id: 'sync' as const, label: '同步' }] : []),
      ...(uses.policy ? [{ id: 'policy' as const, label: '歸屬' }] : []),
    ]
    const saved = await read($, tabAtom)
    const tab = tabs.some(t => t.id === saved) ? saved : 'accounts'
    const notice = await read($, noticeAtom)
    const drawTab = () =>
      tab === 'switch'
        ? drawSwitch($, ui)
        : tab === 'sync'
          ? drawSync($, ui)
          : tab === 'policy'
            ? drawPolicy($, ui)
            : drawAccounts($, ui, e.props.bodyColumns)
    // 一頁畫壞了就說出來、給重讀的按鈕，不要讓整個面板變成空白
    const body = await drawTab().catch((err: unknown) => (
      <Box key="pane-error" flexDirection="column" gap={1}>
        <Text color="warning">{`這一頁畫不出來：${err instanceof Error ? err.message : String(err)}`}</Text>
        <Button
          key="pane-retry"
          label="重新讀取"
          onPress={async () => {
            await update($, desktopAtom, () => null) // 先清掉：重讀的內容和原本一樣時，畫面也會重畫
            await ensureDesktop($, true)
          }}
        />
      </Box>
    ))
    // 桌面版的頁首：標誌、目前帳號與兩條迷你量表（終端機沒有，靠狀態列）
    const curAcc = (await read($, currentAtom)) ? (await read($, accountsAtom))[(await read($, currentAtom)) as string] : undefined
    const liveNow = await read($, liveAtom)
    const swNow = await read($, switchAtom)
    const top = ui.Svg
      ? header({
          account: curAcc ? { label: curAcc.label, color: curAcc.color } : null,
          windows: [
            { label: '5 小時', pct: effectivePct(liveNow?.fiveHour ?? curAcc?.usage?.fiveHour ?? null, await $.clock.now()), reset: null },
            { label: '7 天', pct: effectivePct(liveNow?.sevenDay ?? curAcc?.usage?.sevenDay ?? null, await $.clock.now()), reset: null },
          ],
          thresholds: swNow.on ? [swNow.fiveHour, swNow.sevenDay] : [null, null],
        })
      : null
    const TopSvg = ui.Svg
    return (
      <Box flexDirection="column" gap={1}>
        {top && TopSvg ? <TopSvg source={top.source} alt={top.alt} /> : null}
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          {tabs.map(t => (
            <Button key={`tab-${t.id}`} label={t.label} variant={t.id === tab ? 'primary' : undefined} dimColor={t.id !== tab} onPress={() => setTab($, t.id)} />
          ))}
          <Button
            key="tab-uses"
            label="用法"
            dimColor
            onPress={async () => {
              await update($, draftUsesAtom, () => uses)
              await update($, editingAtom, () => 'uses')
            }}
          />
        </Box>
        {drawUpdate($, ui, await read($, updateAtom))}
        {notice && <Text color="warning">{notice}</Text>}
        {body}
      </Box>
    )
  })
}
