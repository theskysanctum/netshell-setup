'use strict'

const api = window.netshellSetup

const elements = {
  coreLine: document.getElementById('core-line'),
  roms: document.getElementById('roms'),
  bios: document.getElementById('bios'),
  foldersHint: document.getElementById('folders-hint'),
  emulators: document.getElementById('emulators'),
  wireHint: document.getElementById('wire-hint'),
  raUser: document.getElementById('ra-user'),
  raToken: document.getElementById('ra-token'),
  raHint: document.getElementById('ra-hint'),
  log: document.getElementById('log'),
}

let state = null

function log(message, tone = 'plain') {
  const item = document.createElement('li')
  item.className = tone
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  item.innerHTML = `<span class="time">${time}</span><span></span>`
  item.lastElementChild.textContent = message
  elements.log.prepend(item)
}

function summaryLine(summary) {
  const parts = [`${summary.files} config file${summary.files === 1 ? '' : 's'} checked`]
  parts.push(`${summary.changed} updated`)
  if (summary.errors.length > 0) parts.push(`${summary.errors.length} failed`)
  return parts.join(', ')
}

function badge(text, tone) {
  const span = document.createElement('span')
  span.className = `badge ${tone}`
  span.textContent = text
  return span
}

function renderEmulators() {
  elements.emulators.replaceChildren()

  const found = new Map(state.emulators.map((emulator) => [emulator.id, emulator]))

  for (const known of state.knownEmulators) {
    const emulator = found.get(known.id)
    const item = document.createElement('li')
    item.className = emulator ? 'emulator' : 'emulator missing'

    const name = document.createElement('div')
    name.className = 'name'
    name.textContent = known.name

    const detail = document.createElement('div')
    detail.className = 'detail'
    detail.textContent = emulator ? emulator.exePath : 'Not found'

    const badges = document.createElement('div')
    badges.className = 'badges'
    if (emulator) {
      if (known.bios) badges.append(badge('BIOS', 'on'))
      if (known.achievements) badges.append(badge('Achievements', 'on'))
      if (state.settings.overrides[known.id]) badges.append(badge('manual path', 'muted'))
    }

    const actions = document.createElement('div')
    actions.className = 'row-actions'

    const locate = document.createElement('button')
    locate.className = 'ghost'
    locate.textContent = emulator ? 'Change…' : 'Locate…'
    locate.addEventListener('click', async () => {
      state = await api.pickExe(known.id)
      render()
    })
    actions.append(locate)

    if (state.settings.overrides[known.id]) {
      const forget = document.createElement('button')
      forget.className = 'ghost'
      forget.textContent = 'Forget path'
      forget.addEventListener('click', async () => {
        state = await api.clearOverride(known.id)
        render()
      })
      actions.append(forget)
    }

    item.append(name, detail, badges, actions)
    elements.emulators.append(item)
  }
}

function render() {
  const { settings, platforms } = state
  elements.coreLine.textContent = `Core ${platforms.coreVersion} · ${platforms.count} platforms`
  elements.roms.textContent = settings.romsRoot
  elements.bios.textContent = settings.biosRoot
  elements.raUser.value = settings.achievements.username || ''
  renderEmulators()
}

async function withBusy(button, task) {
  button.disabled = true
  try {
    await task()
  } finally {
    button.disabled = false
  }
}

document.getElementById('rescan').addEventListener('click', async (event) => {
  state = await api.state()
  render()
  const found = state.emulators.length
  log(`Rescanned: ${found} emulator${found === 1 ? '' : 's'} found.`)
  event.currentTarget.blur()
})

for (const button of document.querySelectorAll('[data-pick]')) {
  button.addEventListener('click', async () => {
    state = await api.pickRoot(button.dataset.pick)
    render()
    log(`Folder set to ${button.dataset.pick === 'bios' ? state.settings.biosRoot : state.settings.romsRoot}.`)
  })
}

document.getElementById('create-folders').addEventListener('click', async (event) => {
  const button = event.currentTarget
  await withBusy(button, async () => {
    const result = await api.createFolders()
    const roots = result.roots || [result.romsRoot]
    const where = roots.length > 1 ? `${roots.length} game folders and pools` : roots[0]
    elements.foldersHint.textContent = `${result.count} folders ready under ${where}`
    log(`Platform folders created under ${where} (${result.count} platforms).`, 'good')
  })
})

document.getElementById('wire').addEventListener('click', async (event) => {
  const button = event.currentTarget
  await withBusy(button, async () => {
    const { results, summary } = await api.wire()

    for (const result of results) {
      if (result.error) log(`${result.emulatorId}: ${result.error}`, 'bad')
      for (const change of result.changes || []) {
        if (change.changed) log(`${result.emulatorId}: ${change.file}`, 'good')
      }
    }

    elements.wireHint.textContent = summaryLine(summary)
    log(`BIOS wiring: ${summaryLine(summary)}.`, summary.errors.length > 0 ? 'bad' : 'good')
  })
})

document.getElementById('achievements-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = event.currentTarget.querySelector('button')
  const username = elements.raUser.value.trim()
  const token = elements.raToken.value.trim()

  if (username.length === 0 || token.length === 0) {
    elements.raHint.textContent = 'A username and token are both needed.'
    return
  }

  await withBusy(button, async () => {
    try {
      const { results, summary } = await api.achievements({ username, token })
      elements.raToken.value = ''
      elements.raHint.textContent = `Applied: ${summaryLine(summary)}`
      log(`RetroAchievements applied for ${username}: ${summaryLine(summary)}.`, 'good')
      for (const result of results) {
        for (const change of result.changes || []) {
          if (change.changed) log(`${result.emulatorId}: ${change.file}`, 'good')
        }
      }
    } catch (error) {
      elements.raHint.textContent = error.message
      log(error.message, 'bad')
    }
  })
})

api.state().then((initial) => {
  state = initial
  render()
  log(`${initial.emulators.length} emulator${initial.emulators.length === 1 ? '' : 's'} detected.`)
})

// --- The family accent ---------------------------------------------------------------------------
// One colour, six shades, read from NetShell's Settings → Theme. Polled rather than pushed, because
// this program has no channel back to the shell: cheap, and it picks a change up within a few
// seconds without a restart.

const ACCENT_FALLBACK = '#f2f2f2'

function shadeParts(hex) {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''))
  return match ? [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)] : null
}

function toHex(channels) {
  return '#' + channels.map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')
}

function mixTo(target, amount) {
  const channels = shadeParts(currentAccent) || [242, 242, 242]
  const towards = target === 'white' ? 255 : 0
  return toHex(channels.map((value) => value + (towards - value) * amount))
}

let currentAccent = ACCENT_FALLBACK

function applyAccent(accent) {
  const channels = shadeParts(accent)
  if (!channels) return
  currentAccent = accent
  const root = document.documentElement.style
  const luminance = (0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]) / 255
  root.setProperty('--accent', accent)
  root.setProperty('--accent-ink', luminance > 0.55 ? '#0a0a0a' : '#f5f5f5')
  root.setProperty('--shade-100', mixTo('white', 0.82))
  root.setProperty('--shade-200', mixTo('white', 0.62))
  root.setProperty('--shade-300', mixTo('white', 0.36))
  root.setProperty('--shade-400', accent)
  root.setProperty('--shade-500', mixTo('black', 0.3))
  root.setProperty('--shade-600', mixTo('black', 0.55))
}

async function syncShellAccent() {
  const bridge = window.netshellSetup
  if (!bridge || typeof bridge.accent !== 'function') return
  try {
    const accent = await bridge.accent()
    if (accent && accent !== currentAccent) applyAccent(accent)
  } catch {
    // the window keeps the accent it already has
  }
}

syncShellAccent()
setInterval(syncShellAccent, 4000)
