<template>
  <view class="warehouse-page">
    <!-- ====== 顶部标题栏 ====== -->
    <view class="header">
      <view class="header-title">冻语</view>
      <view class="header-subtitle">冷库语音助手</view>
      <view v-if="syncQueueLen > 0" class="sync-badge">
        {{ syncQueueLen }} 条待同步
      </view>
    </view>

    <!-- ====== 中心状态指示器 ====== -->
    <view class="status-zone">
      <view :class="statusCircleClass">
        <text class="status-icon">{{ statusIcon }}</text>
      </view>
      <text :class="statusTextClass">{{ statusLabel }}</text>
      <text v-if="subStatusLabel" class="status-sub">{{ subStatusLabel }}</text>
    </view>

    <!-- ====== 连接信息 ====== -->
    <view class="info-bar">
      <text class="info-label">设备</text>
      <text :class="connected ? 'info-value connected-text' : 'info-value disconnected-text'">
        {{ connected ? (deviceName || 'Oleap 耳机') : '未连接' }}
      </text>
    </view>

    <view class="api-panel">
      <view class="api-copy">
        <text class="api-title">识别链路</text>
        <text class="api-desc">录音会自动转码、识别、解析并写入数据库；也可先用样例验证 API。</text>
      </view>
      <button class="api-test-btn" :disabled="isBusy" @click="handleTestParse">测试解析</button>
      <button class="api-test-btn secondary" @click="openRecords">查看记录</button>
    </view>

    <!-- ====== ASR 识别文本 ====== -->
    <view v-if="asrText" class="panel asr-panel">
      <view class="panel-title">语音识别</view>
      <text class="asr-text">{{ asrText }}</text>
    </view>

    <!-- ====== LLM 结构化结果 ====== -->
    <view v-if="structuredResult" class="panel result-panel">
      <view class="panel-title">AI 解析</view>
      <view class="result-grid">
        <view class="result-item">
          <text class="result-label">操作</text>
          <text class="result-value">{{ structuredResult.operation || '-' }}</text>
        </view>
        <view class="result-item">
          <text class="result-label">货品</text>
          <text class="result-value">{{ structuredResult.product || '-' }}</text>
        </view>
        <view class="result-item">
          <text class="result-label">数量</text>
          <text class="result-value">{{ structuredResult.quantity || '-' }}</text>
        </view>
        <view class="result-item">
          <text class="result-label">库位</text>
          <text class="result-value">{{ structuredResult.location || '-' }}</text>
        </view>
      </view>
      <view v-if="structuredResult.sku" class="sku-row">
        <text class="result-label">SKU</text>
        <text class="result-value sku-value">{{ structuredResult.sku }}</text>
      </view>
      <view v-if="structuredResult.recordId" class="sku-row">
        <text class="result-label">记录ID</text>
        <text class="result-value sku-value">#{{ structuredResult.recordId }}</text>
      </view>
      <view v-if="structuredResult.audioPath" class="sku-row">
        <text class="result-label">音频</text>
        <text class="result-value sku-value">{{ structuredResult.audioPath }}</text>
      </view>
    </view>

    <view v-if="chainVisible" class="panel chain-panel">
      <view class="panel-title">链路证据</view>
      <view v-if="warehouseStore.sessionId" class="chain-row">
        <text class="chain-label">会话</text>
        <text class="chain-value">{{ warehouseStore.sessionId }}</text>
      </view>
      <view v-if="localAudioPath" class="chain-row">
        <text class="chain-label">本机录音</text>
        <text class="chain-value">{{ localAudioPath }}</text>
      </view>
      <view v-if="backendAudioPath" class="chain-row">
        <text class="chain-label">后端音频</text>
        <text class="chain-value">{{ backendAudioPath }}</text>
      </view>
      <view v-if="recordId" class="chain-row">
        <text class="chain-label">数据库</text>
        <text class="chain-value">warehouse_voice_records #{{ recordId }}</text>
      </view>
    </view>

    <!-- ====== 需要确认的异常提醒（橙色闪烁） ====== -->
    <view v-if="needsConfirmation" class="confirm-alert">
      <view class="confirm-alert-icon">⚠️</view>
      <view class="confirm-alert-body">
        <text class="confirm-alert-title">需要确认</text>
        <text class="confirm-alert-desc">库存数据异常，请确认操作</text>
      </view>
      <view class="confirm-actions">
        <button class="confirm-btn" @click="confirmOp">✓ 确认</button>
        <button class="cancel-btn" @click="cancelOp">✗ 取消</button>
      </view>
    </view>

    <!-- ====== TTS 播报状态 ====== -->
    <view v-if="speechStatus !== 'idle'" class="tts-bar">
      <text class="tts-icon">{{ speechStatus === 'speaking' ? '🔊' : speechStatus === 'done' ? '✅' : '❌' }}</text>
      <text class="tts-text">{{ speechStatus === 'speaking' ? '语音播报中...' : speechStatus === 'done' ? '播报完成' : '播报失败' }}</text>
    </view>

    <!-- ====== 热词表 ====== -->
    <view v-if="hotWordList.length > 0" class="panel hotword-panel">
      <view class="panel-title">冷库热词</view>
      <view class="hotword-tags">
        <text
          v-for="(hw, idx) in hotWordList.slice(0, 12)"
          :key="idx"
          class="hotword-tag"
        >{{ hw.word }}</text>
      </view>
    </view>

    <!-- ====== 操作按钮（手套友好，大尺寸） ====== -->
    <view class="action-zone">
      <button
        v-if="!isRecording"
        class="action-btn primary-action"
        :disabled="startDisabled"
        @click="handleStart"
      >
        <text class="action-btn-text">开始录音</text>
      </button>
      <button
        v-else
        class="action-btn stop-action"
        :disabled="isBusy"
        @click="handleStop"
      >
        <text class="action-btn-text">停止录音</text>
      </button>

      <button
        v-if="status === 'error' || status === 'timeout'"
        class="action-btn retry-action"
        @click="handleRetry"
      >
        <text class="action-btn-text">重试</text>
      </button>
    </view>

    <!-- ====== 错误提示 ====== -->
    <view v-if="displayError" class="error-bar">
      <text>{{ displayError }}</text>
    </view>

    <!-- ====== 底部离线队列提示 ====== -->
    <view v-if="syncQueueLen > 0" class="queue-bar">
      <text class="queue-text">离线队列：{{ syncQueueLen }} 条待同步</text>
      <button class="queue-retry-btn" @click="handleSyncQueue">立即同步</button>
    </view>
  </view>
</template>

<script setup>
/**
 * work.vue — 冷库语音助手「冻语」工作台页面
 *
 * 面向冷库作业场景（-18°C 至 0°C），
 * 工人双手戴厚重手套，通过耳机物理按键触发语音交互，
 * App 仅作为数据传输通道和异常信息显示屏。
 *
 * UI: 深蓝底 + 荧光绿文字（高对比度，适合冷库昏暗环境）
 * 按钮: 大尺寸（手套友好）
 */
import { ref, computed, getCurrentInstance, onUnmounted } from 'vue'
import { useVoiceAssistant } from '@/composables/useVoiceAssistant.ts'
import { warehouseStore } from '@/store/warehouse.js'

// ============================================================
// 组件实例引用（兼容 runOleapAction 模式）
// ============================================================
const instance = getCurrentInstance()
const vm = instance.proxy

// ============================================================
// PageProxy 桥接（兼容 Options API 的 runOleapAction 模式）
// ============================================================
const busy = ref(false)
const errorMsg = ref('')
const disposerList = ref([])

const pageProxy = new Proxy(vm, {
  get(target, prop) {
    if (prop === 'busy') return busy.value
    if (prop === 'error') return errorMsg.value
    if (prop === 'disposers') return disposerList.value
    return target[prop]
  },
  set(target, prop, value) {
    if (prop === 'busy') { busy.value = value; return true }
    if (prop === 'error') { errorMsg.value = value; return true }
    if (prop === 'disposers') { disposerList.value = value; return true }
    target[prop] = value
    return true
  }
})

// ============================================================
// 初始化 VoiceAssistant Composable
// ============================================================
const {
  status,
  busy: assistantBusy,
  asrText,
  llmResult,
  needsConfirmation,
  hotWords,
  syncQueue,
  queueLength,
  startListening,
  stopListening,
  confirmOperation,
  cancelOperation,
  retryLastOperation,
  processSyncQueue,
  testTextParse,
  dispose
} = useVoiceAssistant({
  pageProxy,
  scene: 'personal',
  apiTimeout: 60000,
  maxRetries: 3
})

// ============================================================
// 本地计算属性
// ============================================================
const connected = computed(() => warehouseStore.connected)
const deviceName = computed(() => warehouseStore.connectedDevice?.name || '')
const isRecording = computed(() => warehouseStore.isListening)
const structuredResult = computed(() => warehouseStore.structuredResult)
const speechStatus = computed(() => warehouseStore.speechStatus)
const syncQueueLen = computed(() => queueLength.value)
const hotWordList = computed(() => warehouseStore.hotWords)
const displayError = computed(() => errorMsg.value || warehouseStore.error)
const isBusy = computed(() => busy.value || assistantBusy.value)
const startDisabled = computed(() => !connected.value || (isBusy.value && status.value !== 'error' && status.value !== 'timeout'))
const localAudioPath = computed(() => warehouseStore.localAudioPath || structuredResult.value?.localAudioPath || '')
const backendAudioPath = computed(() => structuredResult.value?.audioPath || '')
const recordId = computed(() => structuredResult.value?.recordId || 0)
const chainVisible = computed(() => Boolean(
  localAudioPath.value ||
  backendAudioPath.value ||
  recordId.value ||
  status.value === 'processing'
))

// ============================================================
// 状态指示器 — 图标
// ============================================================
const statusIcon = computed(() => {
  switch (status.value) {
    case 'disconnected': return 'OFF'
    case 'connected':    return 'ON'
    case 'listening':    return 'REC'
    case 'processing':   return 'AI'
    case 'success':      return 'OK'
    case 'error':        return 'ERR'
    case 'timeout':      return 'NET'
    default:             return 'OFF'
  }
})

// ============================================================
// 状态指示器 — CSS 类
// ============================================================
const statusCircleClass = computed(() => {
  const base = 'status-circle'
  switch (status.value) {
    case 'disconnected': return `${base} status-disconnected`
    case 'connected':    return `${base} status-connected`
    case 'listening':    return `${base} status-listening pulse`
    case 'processing':   return `${base} status-processing spin`
    case 'success':      return `${base} status-success`
    case 'error':        return `${base} status-error`
    case 'timeout':      return `${base} status-timeout`
    default:             return base
  }
})

// ============================================================
// 状态文字
// ============================================================
const statusLabel = computed(() => {
  switch (status.value) {
    case 'disconnected': return '未连接'
    case 'connected':    return '环境降噪中'
    case 'listening':    return '正在听取'
    case 'processing':   return 'AI 解析中'
    case 'success':      return needsConfirmation.value ? '待确认' : '操作成功'
    case 'error':        return '操作失败'
    case 'timeout':      return '网络超时'
    default:             return '就绪'
  }
})

const statusTextClass = computed(() => {
  switch (status.value) {
    case 'disconnected': return 'status-text muted-text'
    case 'connected':    return 'status-text connected-text'
    case 'listening':    return 'status-text listening-text'
    case 'processing':   return 'status-text processing-text'
    case 'success':      return needsConfirmation.value ? 'status-text warning-text' : 'status-text success-text'
    case 'error':        return 'status-text error-text'
    case 'timeout':      return 'status-text warning-text'
    default:             return 'status-text'
  }
})

const subStatusLabel = computed(() => {
  switch (status.value) {
    case 'listening':  return '请说出您的操作指令'
    case 'processing': return '正在识别并解析...'
    case 'timeout':    return '音频已保存到本地'
    default:           return ''
  }
})

// ============================================================
// 按钮事件
// ============================================================
async function handleStart() {
  await startListening()
}

async function handleStop() {
  await stopListening()
}

async function handleRetry() {
  await retryLastOperation()
}

async function handleSyncQueue() {
  await processSyncQueue()
}

async function handleTestParse() {
  await testTextParse()
}

function openRecords() {
  uni.navigateTo({
    url: '/pages/warehouse/records'
  })
}

async function confirmOp() {
  await confirmOperation()
}

function cancelOp() {
  cancelOperation()
}

// ============================================================
// 生命周期
// ============================================================
onUnmounted(() => {
  dispose()
})
</script>

<style scoped>
/* ================================================================
   冷库主题 — 深蓝底 + 荧光绿 + 琥珀橙
   高对比度色调，适合 -18°C ~ 0°C 昏暗冷库环境
   ================================================================ */

.warehouse-page {
  width: 100%;
  max-width: 100vw;
  min-height: 100vh;
  padding: 28rpx;
  box-sizing: border-box;
  overflow-x: hidden;
  background: #101828;
  color: #e4e7ec;
  font-family: -apple-system, 'Helvetica Neue', sans-serif;
}

/* ====== 顶部 ====== */
.header {
  display: flex;
  align-items: baseline;
  gap: 16rpx;
  padding: 20rpx 8rpx 16rpx;
  flex-wrap: wrap;
}

.header-title {
  color: #7ee7b8;
  font-size: 48rpx;
  font-weight: 900;
  letter-spacing: 0;
}

.header-subtitle {
  color: #5b8fb4;
  font-size: 22rpx;
  font-weight: 400;
}

.sync-badge {
  margin-left: auto;
  padding: 6rpx 16rpx;
  border-radius: 999px;
  background: #fdb022;
  color: #101828;
  font-size: 20rpx;
  font-weight: 700;
}

/* ====== 中心状态指示器 ====== */
.status-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48rpx 0 32rpx;
  gap: 16rpx;
}

.status-circle {
  width: 160rpx;
  height: 160rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 30rpx;
  font-weight: 900;
  border: 6rpx solid;
  transition: all 0.3s ease;
}

.status-disconnected {
  border-color: #334155;
  background: rgba(51, 65, 85, 0.3);
}

.status-connected {
  border-color: #00ff88;
  background: rgba(0, 255, 136, 0.08);
  box-shadow: 0 0 32rpx rgba(0, 255, 136, 0.15);
}

.status-listening {
  border-color: #00ccff;
  background: rgba(0, 204, 255, 0.1);
  box-shadow: 0 0 48rpx rgba(0, 204, 255, 0.25);
}

.status-processing {
  border-color: #ffb800;
  background: rgba(255, 184, 0, 0.08);
}

.status-success {
  border-color: #00ff88;
  background: rgba(0, 255, 136, 0.12);
}

.status-error {
  border-color: #ff4444;
  background: rgba(255, 68, 68, 0.1);
}

.status-timeout {
  border-color: #ff8800;
  background: rgba(255, 136, 0, 0.1);
}

/* 脉冲动画（录音中） */
.pulse {
  animation: pulse 1.5s ease-in-out infinite;
}

@keyframes pulse {
  0%, 100% { transform: scale(1); opacity: 1; }
  50%      { transform: scale(1.06); opacity: 0.85; }
}

/* 旋转动画（处理中） */
.spin .status-icon {
  animation: spin 1.5s linear infinite;
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to   { transform: rotate(360deg); }
}

.status-text {
  font-size: 32rpx;
  font-weight: 800;
  text-align: center;
}

.muted-text     { color: #5b6e8c; }
.connected-text { color: #7ee7b8; }
.listening-text { color: #84caff; }
.processing-text{ color: #fecd89; }
.success-text   { color: #7ee7b8; }
.warning-text   { color: #fdb022; }
.error-text     { color: #f97066; }

.status-sub {
  color: #5b6e8c;
  font-size: 22rpx;
  text-align: center;
}

/* ====== 连接信息栏 ====== */
.info-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16rpx;
  width: 100%;
  max-width: 100%;
  padding: 16rpx 20rpx;
  margin-bottom: 16rpx;
  box-sizing: border-box;
  overflow: hidden;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.06);
}

.info-label {
  color: #5b6e8c;
  font-size: 24rpx;
}

.info-value {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  font-weight: 700;
  text-align: right;
  overflow-wrap: anywhere;
}

.info-value.connected-text { color: #7ee7b8; }
.info-value.disconnected-text { color: #f97066; }

.api-panel {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 18rpx;
  width: 100%;
  max-width: 100%;
  padding: 20rpx;
  margin-bottom: 16rpx;
  box-sizing: border-box;
  overflow: hidden;
  border-radius: 8px;
  background: rgba(46, 144, 250, 0.08);
  border: 1px solid rgba(46, 144, 250, 0.18);
}

.api-copy {
  flex: 1;
  min-width: 0;
}

.api-title {
  display: block;
  color: #d1e9ff;
  font-size: 24rpx;
  font-weight: 800;
}

.api-desc {
  display: block;
  margin-top: 6rpx;
  color: #98a2b3;
  font-size: 20rpx;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
}

.api-test-btn {
  flex-shrink: 0;
  min-width: 160rpx;
  min-height: 68rpx;
  line-height: 68rpx;
  margin: 0;
  padding: 0 20rpx;
  box-sizing: border-box;
  border-radius: 8px;
  border: none;
  background: #2e90fa;
  color: #ffffff;
  font-size: 24rpx;
  font-weight: 800;
}

.api-test-btn.secondary {
  background: rgba(255, 255, 255, 0.08);
  color: #d1e9ff;
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.api-test-btn[disabled] {
  opacity: 0.45;
}

/* ====== 面板（深色变体） ====== */
.panel {
  width: 100%;
  max-width: 100%;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  padding: 24rpx;
  margin-bottom: 16rpx;
  box-sizing: border-box;
  overflow: hidden;
}

.panel-title {
  color: #5b6e8c;
  font-size: 20rpx;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 2rpx;
  margin-bottom: 16rpx;
}

/* ====== ASR 文本 ====== */
.asr-panel {
  border-color: rgba(0, 204, 255, 0.25);
}

.asr-text {
  display: block;
  color: #e0f0ff;
  font-size: 30rpx;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

/* ====== 结构化结果 ====== */
.result-panel {
  border-color: rgba(0, 255, 136, 0.25);
}

.result-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12rpx;
}

.result-item {
  padding: 16rpx;
  border-radius: 6px;
  background: rgba(0, 255, 136, 0.06);
}

.result-label {
  display: block;
  color: #5b6e8c;
  font-size: 20rpx;
}

.result-value {
  display: block;
  margin-top: 6rpx;
  color: #00ff88;
  font-size: 26rpx;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.sku-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 12rpx;
  padding: 12rpx 16rpx;
  border-radius: 6px;
  background: rgba(0, 255, 136, 0.04);
}

.sku-value {
  color: #00ccff;
  font-family: monospace;
  text-align: right;
  max-width: 70%;
  overflow-wrap: anywhere;
}

.chain-panel {
  border-color: rgba(46, 144, 250, 0.28);
}

.chain-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  padding: 12rpx 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}

.chain-row:last-child {
  border-bottom: none;
}

.chain-label {
  flex: 0 0 150rpx;
  color: #98a2b3;
  font-size: 22rpx;
  line-height: 1.45;
}

.chain-value {
  flex: 1;
  min-width: 0;
  color: #d1e9ff;
  font-size: 22rpx;
  line-height: 1.45;
  text-align: right;
  overflow-wrap: anywhere;
  word-break: break-all;
}

/* ====== 确认提醒（橙色闪烁） ====== */
.confirm-alert {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16rpx;
  padding: 24rpx;
  margin-bottom: 16rpx;
  border-radius: 8px;
  background: rgba(255, 136, 0, 0.12);
  border: 2rpx solid #ff8800;
  animation: flash-warning 1s ease-in-out infinite;
}

@keyframes flash-warning {
  0%, 100% { border-color: #ff8800; box-shadow: 0 0 16rpx rgba(255, 136, 0, 0.2); }
  50%      { border-color: #ffcc00; box-shadow: 0 0 32rpx rgba(255, 204, 0, 0.4); }
}

.confirm-alert-icon {
  font-size: 40rpx;
}

.confirm-alert-body {
  flex: 1;
  min-width: 0;
}

.confirm-alert-title {
  display: block;
  color: #ff8800;
  font-size: 26rpx;
  font-weight: 800;
}

.confirm-alert-desc {
  display: block;
  margin-top: 4rpx;
  color: #ffcc88;
  font-size: 22rpx;
}

.confirm-actions {
  display: flex;
  gap: 12rpx;
  width: 100%;
  margin-top: 12rpx;
}

.confirm-btn {
  flex: 1;
  min-height: 80rpx;
  line-height: 80rpx;
  border-radius: 8px;
  border: none;
  background: #00ff88;
  color: #0a1628;
  font-size: 28rpx;
  font-weight: 800;
}

.cancel-btn {
  flex: 1;
  min-height: 80rpx;
  line-height: 80rpx;
  border-radius: 8px;
  border: 2rpx solid #ff4444;
  background: transparent;
  color: #ff4444;
  font-size: 28rpx;
  font-weight: 800;
}

/* ====== TTS 状态 ====== */
.tts-bar {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 16rpx 20rpx;
  margin-bottom: 16rpx;
  border-radius: 8px;
  background: rgba(0, 255, 136, 0.06);
  border: 1px solid rgba(0, 255, 136, 0.15);
}

.tts-icon { font-size: 28rpx; }

.tts-text {
  color: #00ff88;
  font-size: 24rpx;
}

/* ====== 热词 ====== */
.hotword-panel {
  border-color: rgba(255, 184, 0, 0.15);
}

.hotword-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.hotword-tag {
  padding: 8rpx 16rpx;
  border-radius: 6px;
  background: rgba(255, 184, 0, 0.1);
  color: #ffcc88;
  font-size: 20rpx;
  border: 1px solid rgba(255, 184, 0, 0.2);
}

/* ====== 操作按钮区（手套友好） ====== */
.action-zone {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  width: 100%;
  max-width: 100%;
  margin-top: 24rpx;
  padding: 0 4rpx;
  box-sizing: border-box;
}

.action-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16rpx;
  min-height: 108rpx;
  border-radius: 12px;
  border: none;
  font-size: 34rpx;
  font-weight: 800;
  letter-spacing: 2rpx;
  margin: 0;
  padding: 0 24rpx;
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
}

.action-btn-icon { font-size: 40rpx; }
.action-btn-text { font-size: 34rpx; }

/* 主按钮：荧光绿 */
.primary-action {
  background: #7ee7b8;
  color: #101828;
  box-shadow: 0 4rpx 24rpx rgba(0, 255, 136, 0.3);
}
.primary-action:active {
  background: #00cc6a;
  transform: scale(0.98);
}

/* 停止按钮：红色 */
.stop-action {
  background: #f04438;
  color: #ffffff;
  box-shadow: 0 4rpx 24rpx rgba(255, 68, 68, 0.3);
  animation: pulse-stop 1.5s ease-in-out infinite;
}
.stop-action:active {
  background: #cc0000;
  transform: scale(0.98);
}

@keyframes pulse-stop {
  0%, 100% { box-shadow: 0 4rpx 24rpx rgba(255, 68, 68, 0.3); }
  50%      { box-shadow: 0 4rpx 48rpx rgba(255, 68, 68, 0.5); }
}

/* 重试按钮：琥珀色 */
.retry-action {
  background: #f79009;
  color: #101828;
}
.retry-action:active {
  background: #cc6a00;
  transform: scale(0.98);
}

/* 禁用状态 */
.action-btn[disabled] {
  opacity: 0.35;
  box-shadow: none;
}

/* ====== 错误栏 ====== */
.error-bar {
  width: 100%;
  max-width: 100%;
  padding: 16rpx 20rpx;
  margin-top: 16rpx;
  box-sizing: border-box;
  border-radius: 8px;
  background: rgba(255, 68, 68, 0.12);
  border: 1px solid rgba(255, 68, 68, 0.25);
  color: #ff6666;
  font-size: 24rpx;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

/* ====== 离线队列栏 ====== */
.queue-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  width: 100%;
  max-width: 100%;
  padding: 16rpx 20rpx;
  margin-top: 24rpx;
  box-sizing: border-box;
  border-radius: 8px;
  background: rgba(255, 184, 0, 0.1);
  border: 1px solid rgba(255, 184, 0, 0.2);
}

.queue-text {
  color: #ffcc88;
  font-size: 22rpx;
  flex: 1;
}

.queue-retry-btn {
  min-width: 140rpx;
  min-height: 64rpx;
  line-height: 64rpx;
  border-radius: 6px;
  border: none;
  background: #ffb800;
  color: #0a1628;
  font-size: 22rpx;
  font-weight: 700;
  margin: 0;
  padding: 0 18rpx;
  box-sizing: border-box;
}

@media screen and (max-width: 480px) {
  .api-panel {
    align-items: stretch;
  }

  .api-copy {
    flex-basis: 100%;
  }

  .api-test-btn {
    width: 100%;
    min-width: 0;
  }
}
</style>
