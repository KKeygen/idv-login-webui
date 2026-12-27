<script setup>
import StepTransition from './StepTransition.vue'
import WinSelect from './WinSelect.vue'
import { computed, ref } from 'vue'
import { ArrowLeft, ArrowRight, Check, ExternalLink, FolderOpen } from '@lucide/vue'
import { openExternal } from '../api'
import { cmpGameId, gameTitle, useAppStore } from '../composables/useAppStore'
import { useGameImport } from '../composables/useGameImport'
import ModalShell from './ModalShell.vue'
import MotionProgressRing from './MotionProgressRing.vue'

const stepMoving = ref(false)
const app = useAppStore()
const importing = useGameImport()
const state = importing.state
const steps = ['选择', '确认']
const selectedGame = computed(() => app.state.games.find(game => cmpGameId(game.game_id, state.draft.game_id)))
const selectedTitle = computed(() => state.draft.display_name || gameTitle(selectedGame.value || {}, state.draft.game_id))
const selectedDistributionTitle = computed(() => importing.distributionTitle(state.draft.game_id, importing.selectedDistribution.value))
const distributionOptions = computed(() => importing.manualDistributions.value.map(item => ({
  value: String(item.distribution_id), label: importing.distributionTitle(state.draft.game_id, item.distribution_id),
})))
const selectedWine = computed(() => state.wineCandidates[state.wineCandidate])
const matchingRuntimes = computed(() => state.wineRuntimes.filter(item => item.provider === selectedWine.value?.provider))
const selectedRuntime = computed(() => state.wineManaged ? '工具内置 Wine' : state.wineRuntimeLabel || state.wineRuntimes[state.wineRuntime]?.app || '')
const metalSharpReleases = 'https://github.com/metalsharp/MetalSharp-Wine/releases/tag/v17.0'
const dismissible = computed(() => !state.submitting && !state.picking && !state.controlling)
function selected(candidate) {
  return state.draft.source === 'fever' && cmpGameId(candidate.game_id, state.draft.game_id)
    && candidate.path === state.draft.path && String(candidate.distribution_id ?? -1) === String(state.draft.distribution_id)
}
function distributionFor(result) {
  return importing.distributionTitle(result.game_id, result.distribution_id)
}
</script>

<template>
  <ModalShell :open="importing.supported.value && state.open" title="导入游戏" modal-class="game-import-wizard account-switching-wizard" :dismissible="dismissible" @close="importing.close">
    <ol class="switching-stepper" aria-label="导入步骤"><li v-for="(label, index) in steps" :key="label" :class="{ active: index === state.step, done: index < state.step }" :aria-current="index === state.step ? 'step' : undefined"><span><Check v-if="index < state.step" :size="12" /><template v-else>{{ index + 1 }}</template></span>{{ label }}</li></ol>
    <StepTransition @moving="stepMoving = $event" :step="state.step">
    <div v-if="state.step === 0 && state.loading" class="content-loading"><MotionProgressRing :size="32" aria-label="正在加载" /></div>
    <section v-else-if="state.step === 0" class="switching-game-section">
      <h3>选择游戏</h3>
      <div class="game-import-sources" role="group" aria-label="导入来源">
        <button v-if="importing.wineSupported.value" class="quiet-button" :class="{ selected: state.mode === 'wine' }" :aria-pressed="state.mode === 'wine'" :disabled="importing.busy.value" @click="importing.setMode('wine')">Wine 游戏</button>
        <button class="quiet-button" :class="{ selected: state.mode === 'manual' }" :aria-pressed="state.mode === 'manual'" :disabled="importing.busy.value" @click="importing.setMode('manual')">选择 EXE</button>
        <button v-if="!importing.wineSupported.value" class="quiet-button" :class="{ selected: state.mode === 'fever' }" :aria-pressed="state.mode === 'fever'" :disabled="importing.busy.value" @click="importing.setMode('fever')">发烧游戏平台</button>
      </div>
      <template v-if="state.mode !== 'fever'">
        <label class="game-import-game-label" for="import-game-id">游戏</label>
        <WinSelect id="import-game-id" :model-value="state.draft.game_id" :disabled="importing.busy.value" :options="[{value: '', label: '请选择游戏', disabled: true}, ...app.state.games.map(game => ({value: game.game_id, label: gameTitle(game)}))]" @change="importing.setGame($event.target.value)" />
        <template v-if="distributionOptions.length > 1">
          <label class="game-import-game-label" for="import-distribution-id">游戏版本</label>
          <WinSelect id="import-distribution-id" :model-value="importing.selectedDistribution.value" placeholder="请选择游戏版本" :disabled="importing.busy.value" :options="distributionOptions" @update:model-value="importing.setDistribution" />
        </template>
        <template v-if="state.mode === 'wine'">
          <div class="install-path-field"><FolderOpen :size="16" /><span>选择已有游戏的容器或游戏文件夹</span><button class="inline-command" :disabled="importing.busy.value || !state.draft.game_id" @click="importing.chooseWineFolder"><MotionProgressRing v-if="state.picking && !selectedWine" :size="14" aria-label="正在查找游戏" />{{ state.picking && !selectedWine ? '正在查找…' : '选择目录' }}</button></div>
          <div v-if="state.wineCandidates.length" class="switching-table-wrap game-import-candidates">
            <label v-for="(candidate, index) in state.wineCandidates" :key="candidate.path" class="install-path-field">
              <input type="radio" name="wine-candidate" :checked="state.wineCandidate === index" :disabled="importing.busy.value" @change="importing.selectWineCandidate(index)" />
              <span><strong>{{ candidate.bottle }}</strong> · {{ candidate.provider === 'crossover' ? 'CrossOver' : 'Wine' }}<br /><small :title="candidate.path">{{ candidate.path }}</small></span>
            </label>
          </div>
          <template v-if="selectedWine && !state.wineManaged">
            <label class="game-import-game-label" for="wine-runtime">游戏运行时</label>
            <WinSelect id="wine-runtime" :model-value="String(state.wineRuntime)" :disabled="importing.busy.value" :options="[{ value: '-1', label: matchingRuntimes.length ? '选择 Wine 运行时' : '未找到对应的运行时', disabled: true }, ...state.wineRuntimes.map((item, index) => ({ value: String(index), label: item.app, disabled: item.provider !== selectedWine.provider }))]" @update:model-value="importing.selectWineRuntime" />
            <div class="wine-runtime-actions">
              <button class="quiet-button" :disabled="importing.busy.value" @click="importing.chooseWineRuntime(false)">选择 Wine 应用</button>
              <button class="quiet-button" :disabled="importing.busy.value" @click="importing.chooseWineRuntime(true)">选择运行时目录</button>
            </div>
            <p v-if="state.wineRuntimeLabel" class="switching-option-note wine-runtime-path">{{ state.wineRuntimeLabel }}</p>
            <div v-if="!matchingRuntimes.length && !selectedRuntime && selectedWine.provider === 'wine'" class="wine-runtime-help">
              <strong>还没有安装 Wine？</strong>
              <p>下载已签名的 MetalSharp Wine，解压后将应用拖入「应用程序」。macOS 27 及以上可选择 ARM64 版，macOS 15–26 选择 x86_64 版。然后在这里选择应用。</p>
              <button class="text-button" type="button" @click="openExternal(metalSharpReleases)">获取 MetalSharp Wine <ExternalLink :size="14" /></button>
            </div>
            <p v-else-if="!matchingRuntimes.length && selectedWine.provider === 'crossover' && !selectedRuntime" class="switching-option-note">这是 CrossOver 容器，请选择原有 CrossOver 应用。</p>
          </template>
          <p v-if="!selectedWine && !state.wineManaged" class="switching-option-note">尚未安装 Wine？<button class="text-button" type="button" @click="openExternal(metalSharpReleases)">获取 MetalSharp Wine <ExternalLink :size="14" /></button>。先使用 Wine 安装游戏，再选择对应游戏的容器。</p>
          <p v-if="state.wineManaged" class="switching-option-note">使用工具内置 Wine，自动创建独立运行环境。游戏文件保留在原位置。</p>
          <p v-else class="switching-option-note">导入只登记已有游戏的位置，保留原有 Wine 容器及已安装运行时。</p>
        </template>
        <template v-else>
        <div class="install-path-field" :class="{ empty: !state.draft.path }"><FolderOpen :size="16" /><span :title="state.draft.path">{{ state.draft.path || '选择游戏的 EXE 文件' }}</span><button class="inline-command" :disabled="importing.busy.value" @click="importing.chooseExecutable"><MotionProgressRing v-if="state.picking" :size="14" aria-label="正在选择文件" />{{ state.picking ? '正在选择' : state.draft.path ? '更改' : '选择' }}</button></div>
        <p class="switching-option-note">请选择此游戏的 EXE 文件。</p>
        </template>
        <p v-if="!app.state.games.length" class="switching-validation">没有可选的游戏，请刷新后重试。</p>
      </template>
      <template v-else>
        <div v-if="!state.candidates.length" class="switching-inline-empty">没有可导入的游戏。您也可以选择 EXE 文件。</div>
        <div v-else class="switching-table-wrap game-import-candidates">
          <table class="switching-table" aria-label="发烧平台游戏记录"><thead><tr><th class="switching-check-cell" scope="col">选择</th><th scope="col">游戏与路径</th></tr></thead><tbody><tr v-for="(candidate, index) in state.candidates" :key="`${candidate.game_id}:${candidate.distribution_id}:${candidate.path}`" :class="{ selected: selected(candidate) }"><td class="switching-check-cell"><input :id="`import-candidate-${index}`" type="radio" name="import-candidate" :checked="selected(candidate)" :disabled="importing.busy.value" :aria-label="`选择${gameTitle(candidate)}`" @change="importing.selectCandidate(candidate)" /></td><td><label :for="`import-candidate-${index}`"><strong>{{ gameTitle(candidate) }}</strong><small v-if="distributionFor(candidate)">{{ distributionFor(candidate) }}</small><small>{{ candidate.path }}</small></label></td></tr></tbody></table>
        </div>
      </template>
      <p v-if="importing.pendingFor(state.draft.game_id, importing.selectedDistribution.value)" class="switching-option-note">此游戏版本正在导入。</p>
    </section>
    <section v-else class="switching-game-section">
      <h3>确认导入</h3>
      <dl class="game-import-summary"><dt>游戏</dt><dd>{{ selectedTitle }}</dd><template v-if="selectedDistributionTitle"><dt>游戏版本</dt><dd>{{ selectedDistributionTitle }}</dd></template><dt>来源</dt><dd>{{ state.draft.source === 'fever' ? '发烧游戏平台' : state.draft.source === 'wine' ? 'Wine 游戏' : '选择 EXE' }}</dd><dt>路径</dt><dd>{{ state.draft.path }}</dd><template v-if="state.draft.source === 'wine'"><dt>容器</dt><dd>{{ state.wineManaged ? '自动创建独立环境' : selectedWine?.prefix }}</dd><dt>运行时</dt><dd>{{ selectedRuntime }}</dd></template></dl>
    </section>
    </StepTransition>
    <p v-if="state.error" class="switching-validation" role="alert">{{ state.error }}</p>
    <button v-if="state.error && state.step === 0" class="text-button" :disabled="importing.busy.value" @click="importing.refreshSources">重试</button>
    <template #footer>
      <div class="switching-footer-actions">
        <template v-if="state.step === 0">
          <button class="quiet-button" :disabled="!dismissible" @click="importing.close">稍后再说</button>
          <button class="primary" :disabled="stepMoving || !importing.canConfirm.value" @click="importing.next">下一步<ArrowRight :size="15" /></button>
        </template>
        <template v-else>
          <button class="quiet-button" :disabled="stepMoving || importing.busy.value || state.uncertain" @click="importing.back"><ArrowLeft :size="15" />上一步</button>
          <button v-if="state.uncertain" class="primary" :disabled="importing.busy.value" @click="importing.recoverSubmission">查找导入</button>
          <button v-else class="primary" :disabled="stepMoving || !importing.canConfirm.value" @click="importing.submit">开始导入</button>
        </template>
      </div>
    </template>
  </ModalShell>
</template>
