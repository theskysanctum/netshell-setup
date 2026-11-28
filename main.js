'use strict'

// NetShell Setup - first run for a machine that has no folders or emulator wiring yet.
//
// Everything it does goes through the vendored core:
//   core.platforms.ensureSlugFoldersExist   create <ROM root>/<slug>
//   core.wiring.detectEmulators             which emulators are installed, from disk
//   core.wiring.wireAll                     BIOS folders + RetroArch system_directory
//   core.wiring.applyAchievements           RetroAchievements login per emulator
//
// The app itself owns only its own settings file (rpc roots + manual exe overrides), under its
// own userData folder. Nothing is shared with any other NetShell program at runtime.

const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const core = require('./vendor/netshell-core')
const paths = require('./paths')

const SMOKE = process.argv.includes('--smoke')
const DEFAULT_ROOT = path.join(os.homedir(), 'NetShell')

// The window is NetShell Config, but the app name stays as it was: it decides where the settings
// live (AppData\Roaming\NetShell Setup), and moving it would orphan a machine's saved folders.
app.setName('NetShell Setup')

let mainWindow = null
let settings = null

function settingsFile() {
  return path.join(app.getPath('userData'), 'setup.json')
}

function defaultSettings() {
  return {
    biosRoot: path.join(DEFAULT_ROOT, 'BIOS'),
    overrides: {},
    achievements: { username: '' },
  }
}

function currentSettings() {
  if (settings === null) {
    try {
      const parsed = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
      const defaults = defaultSettings()
      settings = {
        ...defaults,
        ...parsed,
        overrides: { ...defaults.overrides, ...(parsed.overrides || {}) },
        achievements: { ...defaults.achievements, ...(parsed.achievements || {}) },
      }
    } catch {
      settings = defaultSettings()
    }
  }

  // The games and emulators folders are the shell's shared settings, so the folders this app creates
  // and the emulators it finds are the ones every other NetShell program uses.
  const shared = paths.read()
  return { ...settings, romsRoot: shared.romsRoot, emulatorsRoot: shared.emulatorsRoot }
}

function saveSettings(patch = {}) {
  // Only this app's own settings are stored here; the folders are the shell's.
  const { romsRoot, emulatorsRoot, ...own } = { ...currentSettings(), ...patch }
  settings = own
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true })
  fs.writeFileSync(settingsFile(), `${JSON.stringify(settings, null, 2)}\n`)
  return currentSettings()
}

function detectedEmulators() {
  // One level into the shared emulators folder, where NetShell Store installs.
  return core.wiring.detectEmulators({
    overrides: currentSettings().overrides,
    extraRoots: paths.emulatorRoots(),
  })
}

function buildState() {
  const table = core.platforms.current()

  return {
    settings: currentSettings(),
    emulators: detectedEmulators(),
    // Every emulator the core knows how to handle, so the window can show the missing ones too.
    knownEmulators: core.wiring.EMULATORS.map((emulator) => ({
      id: emulator.id,
      name: emulator.name,
      bios: emulator.bios,
      achievements: emulator.achievements,
    })),
    platforms: { count: table.platforms.length, coreVersion: table.coreVersion },
  }
}

/** Turns per-emulator wiring results into the one line the window shows. */
function summarize(results) {
  const files = results.flatMap((result) => result.changes || [])
  return {
    emulators: results.length,
    files: files.length,
    changed: files.filter((file) => file.changed).length,
    errors: results.filter((result) => result.error).map((result) => `${result.emulatorId}: ${result.error}`),
  }
}

function registerHandlers() {
  ipcMain.handle('setup:state', () => buildState())

  ipcMain.handle('setup:pick-root', async (_event, kind) => {
    const label = kind === 'bios' ? 'BIOS' : 'ROMs'
    const result = await dialog.showOpenDialog(mainWindow, {
      title: `Choose the ${label} folder`,
      defaultPath: kind === 'bios' ? currentSettings().biosRoot : currentSettings().romsRoot,
      properties: ['openDirectory', 'createDirectory'],
    })

    if (result.canceled || result.filePaths.length === 0) return buildState()

    const chosen = result.filePaths[0]
    // The games folder is shared with every other NetShell program; the BIOS folder is this app's.
    if (kind === 'bios') saveSettings({ biosRoot: chosen })
    else paths.write({ romsRoot: chosen })
    return buildState()
  })

  ipcMain.handle('setup:pick-exe', async (_event, id) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose the emulator executable',
      properties: ['openFile'],
      filters: [{ name: 'Executables', extensions: ['exe'] }],
    })

    if (result.canceled || result.filePaths.length === 0) return buildState()

    const overrides = { ...currentSettings().overrides, [id]: result.filePaths[0] }
    saveSettings({ overrides })
    return buildState()
  })

  ipcMain.handle('setup:clear-override', (_event, id) => {
    const overrides = { ...currentSettings().overrides }
    delete overrides[id]
    saveSettings({ overrides })
    return buildState()
  })

  ipcMain.handle('setup:create-folders', () => {
    // The games folder and every drive pool: a collection spread over two drives needs the platform
    // folders in both, or the games put in the second one have nowhere to go.
    const roots = paths.romRoots()
    for (const root of roots) core.platforms.ensureSlugFoldersExist(root)
    return { roots, romsRoot: roots[0], count: core.platforms.all().length }
  })

  ipcMain.handle('setup:wire', () => {
    const { romsRoot, biosRoot } = currentSettings()
    fs.mkdirSync(romsRoot, { recursive: true })
    fs.mkdirSync(biosRoot, { recursive: true })

    const results = core.wiring.wireAll({ biosRoot, romsRoot, emulators: detectedEmulators() })
    return { results, summary: summarize(results) }
  })

  ipcMain.handle('setup:achievements', (_event, payload = {}) => {
    const username = String(payload.username || '').trim()
    const token = String(payload.token || '').trim()
    const emulators = detectedEmulators().filter((emulator) => emulator.achievements)

    const results = core.wiring.applyAchievements({ username, token, emulators })
    // The token is a credential: it is used for this pass and deliberately never written to disk.
    saveSettings({ achievements: { username } })
    return { results, summary: summarize(results) }
  })
}

function createWindow({ show = true } = {}) {
  mainWindow = new BrowserWindow({
    width: 1060,
    height: 780,
    minWidth: 860,
    minHeight: 620,
    show,
    backgroundColor: '#0a0a0a',
    // The window wears the glyph its tile wears, so the bar, Alt-Tab and the taskbar agree.
    icon: path.join(__dirname, 'assets', 'icon.png'),
    title: 'NetShell Config',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.removeMenu()
  mainWindow.loadFile(path.join(__dirname, 'index.html'))
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  return mainWindow
}

registerHandlers()

/**
 * --smoke: boots Electron, loads the real window hidden, and reports what the renderer ended up
 * showing plus any renderer error. Used by `npm run smoke` so a broken preload, CSP or renderer
 * exception fails a check instead of only showing up when someone opens the window.
 */
function runSmoke() {
  const errors = []
  const window = createWindow({ show: false })

  window.webContents.on('console-message', (...args) => {
    const details = args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : null
    const level = details ? details.level : args[1]
    const message = details ? details.message : args[2]
    if (level === 'error' || level === 3) errors.push(String(message))
  })

  window.webContents.on('render-process-gone', (_event, details) => {
    errors.push(`renderer gone: ${details.reason}`)
  })

  window.webContents.once('did-finish-load', async () => {
    // Give the initial state() round trip a moment to paint before reading the DOM back.
    await new Promise((resolve) => setTimeout(resolve, 500))

    let rendered = null
    try {
      rendered = await window.webContents.executeJavaScript(
        `({
          rows: document.querySelectorAll('#emulators li').length,
          coreLine: document.getElementById('core-line').textContent,
          roms: document.getElementById('roms').textContent,
          logLines: document.querySelectorAll('#log li').length,
        })`,
      )
    } catch (error) {
      errors.push(`executeJavaScript: ${error.message}`)
    }

    const state = buildState()
    process.stdout.write(
      `${JSON.stringify({
        ok: errors.length === 0,
        coreVersion: state.platforms.coreVersion,
        platforms: state.platforms.count,
        knownEmulators: state.knownEmulators.length,
        found: state.emulators.map((emulator) => `${emulator.id}@${emulator.exePath}`),
        settingsFile: settingsFile(),
        rendered,
        errors,
      })}\n`,
    )

    app.quit()
  })
}

app.whenReady().then(() => {
  if (SMOKE) {
    runSmoke()
    return
  }

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})

// The accent NetShell's Settings → Theme holds. These programs are built and shipped on their own,
// so they read the shell's settings file rather than sharing a module with it: no coupling, and the
// window still opens in the right colour when it is started on its own.
function shellAccent() {
  try {
    const file = path.join(app.getPath('appData'), 'netshell', 'settings.json')
    const prefs = JSON.parse(fs.readFileSync(file, 'utf8'))
    const accent = String(prefs.accent || '')
    return /^#[0-9a-f]{6}$/i.test(accent) ? accent.toLowerCase() : '#f2f2f2'
  } catch {
    return '#f2f2f2'
  }
}

ipcMain.handle('theme:accent', () => shellAccent())
