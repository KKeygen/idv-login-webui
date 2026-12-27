<script setup>
import MotionImage from './MotionImage.vue'
import { downloadPresentation } from '../downloadPresentation'
import { formatSize, parseDownloadRate, formatDuration } from '../launcherFormatting'
import LauncherControls from './LauncherControls.vue'
import LauncherNewsPanel from './LauncherNewsPanel.vue'
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { Clock3, Download, FolderOpen, Pause, Play } from '@lucide/vue'
import { ApiError, openExternal, request, resolveTask, resourceUrl } from '../api'
import { cmpGameId, gameTitle, useAppStore } from '../composables/useAppStore'
import { supportsNextFeverFeatures } from '../featureVersions'
import { importErrorMessage, importResultWarning, importTargetKey, postImportDownload, useGameImport } from '../composables/useGameImport'
import { requiredInstallBytes as resolveRequiredInstallBytes } from '../installRequirements'
import { showConfirm } from '../dialogService'
import GameSettingsModal from './GameSettingsModal.vue'
import InstallGameModal from './InstallGameModal.vue'
import MotionProgressRing from './MotionProgressRing.vue'

const app = useAppStore()
const importing = useGameImport()
const distributionId = computed({ get: () => app.state.distributionId, set: value => app.setDistribution(value) })
const selectedImport = computed(() => importing.pendingFor(app.state.gameId, distributionId.value))
const showNews = ref(localStorage.getItem('idv.news.visible') !== 'false')
const gameSettingsOpen = ref(false)
const installModalOpen = ref(false)
const targetDir = ref('')
const targetStatus = ref(null)
const activeTaskId = ref('')
const downloadStatus = ref(null)
const controlPending = ref('')
const choosingPath = ref(false)
const now = ref(Date.now())
const easterClickCount = ref(0)
const easterFrameSrc = ref('')
const easterFrameReady = ref(false)
let downloadGeneration = 0
let selectionGeneration = 0
let pathRequestGeneration = 0
let clockTimer = null
let viewActive = true
const launcherReady = computed(() => Boolean(app.state.launcher?.game_id))
const EASTER_EGG_URL = 'https://goldrush.snakekiss.com/'

const distributions = computed(() => app.state.launcher?.distributions || [])
const distribution = computed(() => distributions.value.find(item => String(item.distribution_id) === String(distributionId.value))
  || (distributionId.value === '-1' ? null : distributions.value[0]) || null)
const installation = computed(() => {
  if (distribution.value) return distribution.value.installation || null
  const unassigned = app.currentGame.value?.installations?.find(item => String(item.distribution_id ?? -1) === '-1')
  return unassigned || (!distributions.value.length ? app.state.launcher?.game?.installation : null) || null
})
const installationId = computed(() => installation.value?.installation_id || '')
const installed = computed(() => Boolean(installation.value?.installed))
const needsUpdate = computed(() => Boolean(distribution.value?.needs_update))
const canRepairMissing = computed(() => Boolean(
  supportsNextFeverFeatures(app.state.backendVersion) && installationId.value
  && !installed.value && distribution.value?.can_update
))
const fever = computed(() => distribution.value?.fever || {})
const canImportFever = computed(() => Boolean(distribution.value?.can_import_fever))
const installRequirements = computed(() => distribution.value?.install_requirements || {})
const requiredInstallBytes = computed(() => resolveRequiredInstallBytes(installRequirements.value))
const downloadActive = computed(() => Boolean(activeTaskId.value && downloadStatus.value?.status === 'pending'))
const downloadPaused = computed(() => Number(downloadStatus.value?.state) === 6 || String(downloadStatus.value?.phase || '') === '下载已暂停')
const downloadDeterminate = computed(() => [3, 4, 5, 6].includes(Number(downloadStatus.value?.state)) && Number.isFinite(Number(downloadStatus.value?.progress_percent ?? NaN)))
const downloadPercent = computed(() => Math.max(0, Math.min(100, Number(downloadStatus.value?.progress_percent) || 0)))
const downloadEtaSupported = computed(() => supportsNextFeverFeatures(app.state.backendVersion))
const downloadRemaining = computed(() => {
  if (downloadPaused.value) return '已暂停'
  const status = downloadStatus.value || {}
  // Metrics describe the current phase, not the entire multi-stage install.
  if (controlPending.value || status.requested_action || ![3, 4, 5].includes(Number(status.state))) return '预估中…'
  const total = Number(status.total_bytes)
  const percent = Number(status.progress_percent ?? NaN)
  const rate = parseDownloadRate(status.rate)
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(percent) || percent < 0 || percent >= 100 || !rate) return '预估中…'
  const seconds = Math.ceil(total * (1 - percent / 100) / rate)
  return Number.isFinite(seconds) ? `预计剩余 ${formatDuration(seconds * 1000)}` : '预估中…'
})
const downloadElapsed = computed(() => {
  const startedAt = Number(downloadStatus.value?.created_at) * 1000
  return formatDuration(startedAt ? Math.max(0, now.value - startedAt) : 0)
})
const downloadDisplay = computed(() => downloadPresentation(downloadStatus.value || {}, controlPending.value))
const downloadStages = computed(() => downloadStatus.value?.stages || {})
const downloadVisual = computed(() => downloadActive.value ? {
  display: downloadDisplay.value,
  percent: downloadPercent.value,
  determinate: downloadDeterminate.value,
  etaSupported: downloadEtaSupported.value,
  remaining: downloadRemaining.value,
  stages: downloadStages.value,
  error: downloadStatus.value?.error,
} : null)
const sharedLauncher = computed(() => ({
  ...(app.currentGame.value?.launcher || {}),
  ...(app.state.launcherVisual || {}),
  ...(app.state.launcher?.launcher || {}),
  ...(distributions.value.map(item => item.launcher || {}).find(item => item.background_image || item.main_image || item.logo || item.display_name) || {}),
}))
function mergeLauncher(primary = {}) {
  const merged = { ...sharedLauncher.value }
  for (const [key, value] of Object.entries(primary || {})) if (value !== null && value !== '' && value !== undefined) merged[key] = value
  return merged
}
const launcher = computed(() => mergeLauncher(distribution.value?.launcher))
const hero = computed(() => resourceUrl(launcher.value.background_image || launcher.value.main_image || ''))
const brandLogo = computed(() => resourceUrl(launcher.value.game_library_logo || launcher.value.logo || ''))
const newsCover = computed(() => resourceUrl(launcher.value.main_image || ''))
const title = computed(() => gameTitle({ ...app.currentGame.value, launcher: launcher.value }, app.state.gameId))
const news = computed(() => launcher.value.activities_and_news?.tops || launcher.value.news || app.currentGame.value?.news || [])
const newsMoreUrl = computed(() => launcher.value.activities_and_news?.more_url || '')
const brandButtonStyle = computed(() => {
  const gradient = String(launcher.value.button_gradient || '')
  const stops = [...gradient.matchAll(/stop:\d+(?:\.\d+)?\s+(#[0-9a-f]{6,8})/gi)].map(match => match[1])
  // Some launcher records publish both button_color and a decorative
  // multi-stop gradient.  The shared capsule deliberately uses one flat
  // colour so its two hit targets never look like separate buttons.
  const background = launcher.value.button_color || stops[0] || ''
  return background ? { '--brand-button': background, '--brand-button-text': launcher.value.button_text_color || '#fff' } : {}
})

function captureSelection() {
  return {
    generation: selectionGeneration,
    gameId: app.state.gameId,
    distributionId: String(distributionId.value ?? ''),
    installationId: installationId.value,
    title: title.value,
  }
}
function selectionMatches(scope) {
  return Boolean(
    scope.generation === selectionGeneration
    && cmpGameId(scope.gameId, app.state.gameId)
    && String(scope.distributionId) === String(distributionId.value ?? ''),
  )
}

function resetEasterEgg() {
  easterClickCount.value = 0
  easterFrameReady.value = false
  easterFrameSrc.value = ''
}

function handleEasterBackgroundClick() {
  if (easterFrameSrc.value) return
  easterClickCount.value += 1
  if (easterClickCount.value === 3) app.notify('背景里好像藏着什么，再点击两次。')
  if (easterClickCount.value === 4) app.notify('再点击一次。')
  if (easterClickCount.value >= 5) easterFrameSrc.value = EASTER_EGG_URL
}

function handleEasterFrameLoad() {
  easterFrameReady.value = true
}

function handleEasterFrameError() {
  resetEasterEgg()
  app.notify('隐藏展示暂时无法打开', 'error')
}
async function refreshIfCurrent(scope) {
  if (selectionMatches(scope)) await app.refreshCurrent()
}

watch(distributions, list => {
  if (!app.state.launcher?.game_id || !cmpGameId(app.state.launcher.game_id, app.state.gameId)) return
  if (selectedImport.value || (distributionId.value === '-1'
    && app.state.railTabs.some(tab => tab.key === importTargetKey(app.state.gameId, -1)))) return
  const preferred = app.state.launcher?.game?.default_distribution
  if (!list.some(item => String(item.distribution_id) === app.state.distributionId)) app.setDistribution(list.find(item => item.distribution_id === preferred)?.distribution_id ?? list[0]?.distribution_id ?? '')
}, { immediate: true })
watch(
  [() => app.state.gameId, distributionId, () => distribution.value?.active_task],
  ([gameId, selectedDistribution, task], previous = []) => {
    const selectionChanged = previous.length && (
      !cmpGameId(gameId, previous[0]) || String(selectedDistribution) !== String(previous[1])
    )
    if (selectionChanged) {
      resetEasterEgg()
      selectionGeneration += 1
      pathRequestGeneration += 1
      downloadGeneration += 1
      activeTaskId.value = ''
      downloadStatus.value = null
      controlPending.value = ''
      choosingPath.value = false
      targetDir.value = ''
      targetStatus.value = null
      installModalOpen.value = false
      gameSettingsOpen.value = false
    }
    if (!task?.task_id || task.status !== 'pending') return
    if (task.task_id === activeTaskId.value && downloadStatus.value?.status === 'pending') {
      downloadStatus.value = { ...downloadStatus.value, ...task }
      return
    }
    monitorDownload(task.task_id, task)
  },
  { immediate: true },
)

function stopClock() {
  if (clockTimer !== null) clearInterval(clockTimer)
  clockTimer = null
}
function syncClock() {
  stopClock()
  if (downloadEtaSupported.value || !viewActive || !downloadActive.value || document.visibilityState === 'hidden') return
  now.value = Date.now()
  clockTimer = setInterval(() => { now.value = Date.now() }, 1000)
}
watch(downloadActive, syncClock, { immediate: true })
watch(downloadEtaSupported, syncClock)
onMounted(() => document.addEventListener('visibilitychange', syncClock))
onActivated(() => { viewActive = true; syncClock() })
onDeactivated(() => { viewActive = false; stopClock(); resetEasterEgg() })
onBeforeUnmount(() => { document.removeEventListener('visibilitychange', syncClock); stopClock(); resetEasterEgg(); downloadGeneration += 1 })

async function inspectTargetPath(path) {
  return request('/native/path-status', { query: { path } })
}

async function chooseDirectory() {
  if (choosingPath.value) return ''
  const requestGeneration = ++pathRequestGeneration
  const scope = captureSelection()
  choosingPath.value = true
  try {
    const selected = await app.guarded('pick-directory', async () => {
      const pending = await request('/native/pick-directory', {
        method: 'POST',
        body: { title: `选择${scope.title}安装目录`, default_path: targetDir.value },
      })
      const picked = await resolveTask(pending, '/native/task-status')
      if (!picked || picked.cancelled || !picked.path) return null
      return { path: picked.path, status: await inspectTargetPath(picked.path) }
    }, { optional: true })
    if (!selected || requestGeneration !== pathRequestGeneration || !selectionMatches(scope)) return ''
    targetDir.value = selected.path
    targetStatus.value = selected.status
    return selected.path
  } catch {
    return ''
  } finally {
    if (requestGeneration === pathRequestGeneration) choosingPath.value = false
  }
}

function beginDownload(task, kind) {
  if (!task?.task_id) return
  monitorDownload(task.task_id, {
    ...task,
    kind,
    created_at: task.created_at || Math.floor(Date.now() / 1000),
    phase: task.phase || '正在准备下载…',
    progress_percent: task.progress_percent || 0,
  })
}

function followPostImport(result) {
  const task = postImportDownload(result)
  if (!task.id || !cmpGameId(result.game_id, app.state.gameId)
    || String(result.distribution_id) !== String(distributionId.value)
    || activeTaskId.value === task.id || downloadStatus.value?.task_id === task.id) return
  beginDownload({ task_id: task.id, operation: task.operation }, 'launcher-update')
}

watch(() => [...importing.state.tasks].reverse().find(task => task.status === 'done' && task.success && postImportDownload(task).id
  && cmpGameId(task.game_id, app.state.gameId) && String(task.distribution_id) === String(distributionId.value)), task => {
  if (task) followPostImport(task)
})

async function submitLegacyImport(name, endpoint, options, optional = false) {
  return app.guarded(name, async () => {
    try {
      const result = await request(endpoint, options)
      if (result?.success === false) throw new Error(result.error)
      return result
    } catch (error) {
      if (optional && error instanceof ApiError && error.status === 404) throw error
      throw new Error(importErrorMessage(error.message))
    }
  }, { optional })
}

function reportLegacyPostImport(result, gameId, requestedDistribution) {
  if (!result?.success) return
  followPostImport(result)
  const correction = importing.distributionCorrection(result.game_id || gameId, requestedDistribution, result.distribution_id)
  const warning = importResultWarning(result)
  const message = ['已导入', correction, warning].filter(Boolean).join('。')
  app.notify(message, warning ? 'warning' : 'success')
}

async function monitorDownload(taskId, initial = {}) {
  const generation = ++downloadGeneration
  activeTaskId.value = taskId
  downloadStatus.value = { status: 'pending', ...initial, task_id: taskId }
  controlPending.value = ''
  while (generation === downloadGeneration && activeTaskId.value === taskId) {
    try {
      const status = await request('/native/task-status', { query: { task_id: taskId } })
      if (generation !== downloadGeneration || activeTaskId.value !== taskId) return
      downloadStatus.value = { ...downloadStatus.value, ...status }
      if (
        (controlPending.value === 'pause' && status.state === 6)
        || (controlPending.value === 'resume' && status.state !== 6)
      ) controlPending.value = ''
      if (status.status !== 'pending') {
        activeTaskId.value = ''
        controlPending.value = ''
        await app.refreshCurrent()
        const operation = status.operation || downloadStatus.value?.operation
        const action = operation === 'repair' ? '修复' : status.kind === 'launcher-update' ? '更新' : '下载'
        if (status.success) app.notify(operation === 'update' && status.download_async === false ? '已是最新版本，无需更新' : `游戏${action}完成`, 'success')
        else app.notify(status.error || `游戏${action}失败`, 'error')
        return
      }
    } catch (error) {
      if (generation !== downloadGeneration) return
      app.notify(error.message || '获取下载进度失败', 'error')
      return
    }
    await new Promise(resolve => setTimeout(resolve, viewActive && document.visibilityState !== 'hidden' ? 750 : 1800))
  }
}

async function toggleDownload() {
  if (!downloadActive.value || controlPending.value || !downloadDisplay.value.action) return
  const action = downloadDisplay.value.action
  controlPending.value = action
  downloadStatus.value = {
    ...downloadStatus.value,
    phase: action === 'pause' ? '正在暂停…' : '正在恢复…',
  }
  try {
    await request('/native/download-control', {
      method: 'POST',
      body: { task_id: activeTaskId.value, action },
    })
  } catch (error) {
    controlPending.value = ''
    app.notify(error.message || '下载控制失败', 'error')
  }
}

function openInstall() {
  targetDir.value = ''
  targetStatus.value = null
  installModalOpen.value = true
}
async function install() {
  if (!targetDir.value) return chooseDirectory()
  const scope = captureSelection()
  const target = targetDir.value
  const freeBytes = Number(targetStatus.value?.disk_free_bytes)
  if (!selectionMatches(scope)) return
  if (!Number.isFinite(freeBytes)) {
    app.notify('尚未读取到所选磁盘的可用空间', 'warning')
    return
  }
  if (freeBytes < requiredInstallBytes.value) {
    app.notify(`所选磁盘空间不足，至少需要 ${formatSize(requiredInstallBytes.value)}`, 'error')
    return
  }
  await app.guarded('install', async () => {
    const pending = await request('/launcher-install', {
      query: { game_id: scope.gameId, distribution_id: scope.distributionId },
      body: { target_dir: target, concurrent: 4 },
    })
    if (pending?.success === false) throw new Error(pending.error || '启动游戏下载失败')
    const stillCurrent = selectionMatches(scope)
    if (pending?.status === 'pending' && pending.task_id) {
      if (stillCurrent) beginDownload(pending, 'launcher-install')
      if (stillCurrent) installModalOpen.value = false
      refreshIfCurrent(scope).catch(() => {})
      app.notify(`${scope.title}下载已在后台开始`, 'success')
    } else {
      if (stillCurrent) installModalOpen.value = false
      await refreshIfCurrent(scope)
      app.notify(`${scope.title}游戏文件已就绪`, 'success')
    }
    return pending
  }, { optional: true })
}
async function locate() {
  const scope = captureSelection()
  const selectedDistribution = scope.distributionId || -1
  if (importing.supported.value) return importing.openWizard({
    source: 'manual', gameId: scope.gameId, distributionId: selectedDistribution,
  })
  const picked = await app.guarded('pick-game', async () => {
    const pending = await request('/native/pick-executable', { method: 'POST', body: { title: `定位${scope.title}启动程序` } })
    return resolveTask(pending, '/native/task-status')
  }, { optional: true })
  if (!picked || picked.cancelled || !picked.path) return
  if (!selectionMatches(scope)) {
    app.notify('已切换游戏，本次路径选择未应用', 'warning')
    return
  }
  const imported = await submitLegacyImport('locate-game', '/launcher-locate', {
    method: 'POST',
    body: {
      game_id: scope.gameId, path: picked.path,
      ...(importing.stableRouting.value ? { distribution_id: selectedDistribution } : {}),
      ...(app.supportsFeverUpdateModes.value ? { update_after_import: true } : {}),
    },
  }, true)
  reportLegacyPostImport(imported, scope.gameId, selectedDistribution)
  await refreshIfCurrent(scope)
}
async function update({ repair = canRepairMissing.value } = {}) {
  if ((!installed.value && !canRepairMissing.value) || !distribution.value?.can_update) return
  const scope = captureSelection()
  gameSettingsOpen.value = false
  const explicitMode = app.supportsFeverUpdateModes.value
  await app.guarded('update', async () => {
    const pending = await request('/launcher-update', {
      query: {
        game_id: scope.gameId,
        distribution_id: scope.distributionId,
        installation_id: scope.installationId,
        ...(explicitMode ? { repair: repair ? 1 : 0 } : {}),
      },
    })
    const action = explicitMode && (pending?.operation === 'repair' || (!pending?.operation && repair)) ? '修复' : '更新'
    if (pending?.success === false) throw new Error(pending.error || `游戏${action}失败`)
    const stillCurrent = selectionMatches(scope)
    if (pending?.status === 'pending' && pending.task_id) {
      if (stillCurrent) beginDownload(pending, 'launcher-update')
      refreshIfCurrent(scope).catch(() => {})
      app.notify(`${scope.title}${action}已在后台开始`, 'success')
    } else {
      await refreshIfCurrent(scope)
      app.notify(`${scope.title}${action}完成`, 'success')
    }
  }, { optional: true })
}
async function start() {
  const scope = captureSelection()
  await app.mutate('start', '/start-game', {
    query: { game_id: scope.gameId, installation_id: scope.installationId },
  }, { reload: false })
  await refreshIfCurrent(scope)
}
async function remove() {
  if (!installation.value) return
  const scope = captureSelection()
  const confirmed = await showConfirm('只删除启动器中的安装记录，不会删除磁盘中的游戏文件。', { title: '移除安装记录', confirmText: '移除', danger: true })
  if (!confirmed || !selectionMatches(scope)) return
  await app.mutate('remove-install', '/launcher-remove-installation', {
    query: { game_id: scope.gameId, installation_id: scope.installationId },
  }, { reload: false })
  await refreshIfCurrent(scope)
  gameSettingsOpen.value = false
}
async function importFever() {
  const scope = captureSelection()
  const feverSnapshot = { ...fever.value }
  const selectedDistribution = feverSnapshot.distribution_id ?? scope.distributionId
  if (importing.supported.value) return importing.openWizard({
    source: 'fever', gameId: scope.gameId,
    distributionId: selectedDistribution, path: feverSnapshot.path || '',
  })
  const updateAfterImport = app.supportsFeverUpdateModes.value
  const imported = await submitLegacyImport('fever', '/launcher-import-fever', {
    method: updateAfterImport ? 'POST' : 'GET',
    query: {
      ...(updateAfterImport ? { update_after_import: 1 } : {}),
      game_id: scope.gameId,
      distribution_id: selectedDistribution,
      path: feverSnapshot.path || '',
    },
  })
  reportLegacyPostImport(imported, scope.gameId, selectedDistribution)
  await refreshIfCurrent(scope)
}
async function importFeverList() {
  const scope = captureSelection()
  if (importing.supported.value) return importing.openWizard({ source: 'fever', gameId: scope.gameId })
  const data = await request('/fever-games')
  if (!selectionMatches(scope)) {
    app.notify('已切换游戏，本次导入未继续', 'warning')
    return
  }
  const item = (data.games || []).find(row => cmpGameId(row.game_id, scope.gameId) || cmpGameId(row.matched_game_id, scope.gameId)) || data.games?.[0]
  if (!item) return app.notify('没有找到可导入的发烧游戏平台记录', 'warning')
  const updateAfterImport = app.supportsFeverUpdateModes.value
  const imported = await submitLegacyImport('fever-list', '/launcher-import-fever', {
    method: updateAfterImport ? 'POST' : 'GET',
    query: {
      ...(updateAfterImport ? { update_after_import: 1 } : {}),
      game_id: item.matched_game_id || item.game_id,
      distribution_id: item.distribution_id ?? -1,
      path: item.path || '',
    },
  })
  reportLegacyPostImport(imported, item.matched_game_id || item.game_id, item.distribution_id ?? -1)
  await refreshIfCurrent(scope)
}
async function locateFromSettings() { gameSettingsOpen.value = false; await locate() }
async function importFeverFromSettings() { gameSettingsOpen.value = false; await importFever() }
async function importFeverListFromSettings() { gameSettingsOpen.value = false; await importFeverList() }
function toggleNews() { showNews.value = !showNews.value; localStorage.setItem('idv.news.visible', String(showNews.value)) }
function downloadPhaseLabel(phase, fallback = '正在处理…') {
  const key = String(phase || '').trim()
  const labels = {
    preparing: '正在准备下载…',
    checking: '正在检查现有文件…',
    download_started: '下载核心已启动…',
    downloading: '正在下载文件…',
    verifying: '正在校验文件…',
    building: '正在写入文件…',
    finalizing: '正在完成安装…',
    paused: '下载已暂停',
    retrying: '网络异常，正在重试…',
    finished: '下载完成',
    failed: '下载失败',
  }
  if (labels[key]) return labels[key]
  return key && !/^[\x00-\x7f]+$/.test(key) ? key : fallback
}
</script>

<template>
  <section class="launcher-view">
    <MotionImage class="launcher-hero-image" :class="{ 'is-easter-hidden': easterFrameReady }" :src="hero" />
    <div class="hero-shade" :class="{ 'is-easter-hidden': easterFrameReady }"></div>
    <button
      v-if="hero && !easterFrameSrc"
      class="launcher-easter-hit-area"
      type="button"
      tabindex="-1"
      aria-hidden="true"
      data-reveal="off"
      @click="handleEasterBackgroundClick"
    ></button>
    <iframe
      v-if="easterFrameSrc"
      class="launcher-easter-frame"
      :class="{ 'is-ready': easterFrameReady }"
      :src="easterFrameSrc"
      title="勘探快跑"
      allow="autoplay"
      sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerpolicy="no-referrer"
      @load="handleEasterFrameLoad"
      @error="handleEasterFrameError"
    ></iframe>
    <section class="launcher-identity" data-navigation-foreground>
      <!-- The outgoing Frame snapshot already owns the old identity. A second
           out-in fade would leave the previous game's logo in the new page. -->
      <img v-if="brandLogo" :key="brandLogo" class="launcher-brand-logo" :src="brandLogo" :alt="title" width="330" height="138" decoding="async" />
      <h1 v-else :key="title">{{ title }}</h1>
    </section>

    <div class="launcher-bottom" data-navigation-foreground>
      <LauncherNewsPanel :visible="showNews" :cover="newsCover" :items="news" :more-url="newsMoreUrl" @hide="toggleNews" @open="openExternal" />

      <LauncherControls
        :download="downloadVisual"
        :import-task="selectedImport"
        :import-controlling="importing.state.controlling"
        :accent="!selectedImport && !downloadActive && launcherReady && !app.state.busy"
        :brand-style="brandButtonStyle"
        :locate-visible="!importing.wineSupported.value && !installed && !canImportFever && Boolean(distribution?.can_download)"
        :locate-disabled="Boolean(app.state.busy)"
        @cancel-import="importing.cancel(selectedImport)"
        @settings="gameSettingsOpen = true"
        @locate="locate"
      >
          <button v-if="downloadActive" class="primary large download-toggle" :disabled="Boolean(controlPending) || !downloadDisplay.action" @click="toggleDownload">
            <span class="download-collapsed-label"><span><Download v-if="downloadDisplay.transferring" :size="12" />{{ downloadDisplay.label }}</span><small v-if="downloadDisplay.transferring && downloadEtaSupported"><Clock3 :size="12" />{{ downloadRemaining }}</small></span>
            <span class="download-control-label"><Play v-if="downloadDisplay.action === 'resume'" :size="18" /><Pause v-else-if="downloadDisplay.action === 'pause'" :size="18" />{{ downloadDisplay.actionLabel }}</span>
          </button>
          <button v-else-if="!launcherReady" class="primary large" disabled><MotionProgressRing :size="20" aria-label="正在读取游戏状态" />正在读取游戏状态…</button>
          <button v-else-if="!installed && importing.wineSupported.value" class="primary large" :disabled="Boolean(app.state.busy)" @click="locate"><FolderOpen />导入游戏</button>
          <button v-else-if="(installed && needsUpdate) || canRepairMissing" class="primary large" :disabled="Boolean(app.state.busy)" @click="update"><MotionProgressRing v-if="app.state.busy === 'update'" :size="18" :aria-label="canRepairMissing ? '正在修复游戏' : '正在更新游戏'" /><Download v-else />{{ app.state.busy === 'update' ? (canRepairMissing ? '正在修复…' : '正在更新…') : canRepairMissing ? '修复游戏' : '更新游戏' }}</button>
          <button v-else-if="installed" class="primary large" :disabled="Boolean(app.state.busy)" @click="start"><MotionProgressRing v-if="app.state.busy === 'start'" :size="20" aria-label="正在启动游戏" /><Play v-else />{{ app.state.busy === 'start' ? '正在启动…' : '开始游戏' }}</button>
          <button v-else-if="canImportFever" class="primary large" :disabled="Boolean(app.state.busy)" @click="importFever"><MotionProgressRing v-if="app.state.busy === 'fever'" :size="20" aria-label="正在导入" /><Download v-else />导入游戏</button>
          <button v-else-if="distribution?.can_download" class="primary large" :disabled="Boolean(app.state.busy)" @click="openInstall"><Download />下载游戏</button>
          <button v-else class="primary large" :disabled="Boolean(app.state.busy)" @click="locate"><MotionProgressRing v-if="['pick-game', 'locate-game'].includes(app.state.busy)" :size="20" :aria-label="app.state.busy === 'pick-game' ? '正在选择文件' : '正在导入'" /><FolderOpen v-else />导入游戏</button>
      </LauncherControls>
    </div>

    <InstallGameModal
      :open="installModalOpen"
      :title="title"
      :path="targetDir"
      :path-status="targetStatus"
      :requirements="installRequirements"
      :busy="app.state.busy === 'install'"
      :path-busy="choosingPath"
      @close="installModalOpen = false"
      @choose="chooseDirectory"
      @install="install"
    />

    <GameSettingsModal
      :open="gameSettingsOpen"
      :title="title"
      @close="gameSettingsOpen = false"
      @update="update"
      @locate="locateFromSettings"
      @remove="remove"
      @import-fever="importFeverFromSettings"
      @import-fever-list="importFeverListFromSettings"
    />
  </section>
</template>
