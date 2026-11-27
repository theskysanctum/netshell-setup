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
    elements.foldersHint.textContent = `${result.count} folders ready under ${result.romsRoot}`
    log(`Platform folders created under ${result.romsRoot} (${result.count} platforms).`, 'good')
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
