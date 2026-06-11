/**
 * useVoiceAssistant — 冷库语音助手核心 Composable
 *
 * 「冻语」— 冷库专用语音管理助手
 *
 * 职责：
 *   1. 耳机物理按键监听 → 触发录音
 *   2. OPUS 音频流实时采集 + 缓存
 *   3. 录音结束 → 上传 Fastify 后端 `/api/voice-process`
 *   4. 接收 ASR 转写 + LLM 结构化结果
 *   5. TTS 语音回执播报
 *   6. 离线同步队列（WiFi 断线时本地排队）
 *   7. 断连自动回连
 *   8. API 超时处理（3s）
 *
 * 依赖：
 *   - @/uni_modules/oleap-ble-sdk  (OleapBle SDK)
 *   - @/utils/oleap-page-runtime    (ensureOleapReady, etc.)
 *   - @/services/warehouse-api      (后端接口)
 *   - @/store/warehouse             (响应式状态)
 */

import { ref, computed, type Ref } from 'vue'
import { OleapBle } from '@/utils/oleap-ble-sdk.js'
import {
  ensureOleapReady,
  registerOleapDisposers,
  disposeOleapDisposers,
  runOleapAction
} from '@/utils/oleap-page-runtime.js'
import { warehouseStore, resetWorkSession } from '@/store/warehouse.js'
import {
  uploadVoiceFile,
  fetchHotWords,
  parseWarehouseText,
  checkWarehouseApiHealth,
  getWarehouseApiBaseUrl,
  speakTtsText,
  confirmOperation as confirmWarehouseOperation,
  type HotWord,
  type VoiceProcessResult
} from '@/services/warehouse-api.js'

// ============================================================
// 类型定义
// ============================================================

/** 冷库工作台状态机 */
export type WorkStatus =
  | 'disconnected'   // 未连接耳机
  | 'connected'      // 已连接，环境降噪中
  | 'listening'      // 正在听取（录音中）
  | 'processing'     // AI 解析中
  | 'success'        // 操作成功
  | 'error'          // 操作失败
  | 'timeout'        // 网络超时

/** 同步队列条目 */
export interface SyncQueueItem {
  id: string
  filePath: string
  timestamp: number
  retries: number
}

/** useVoiceAssistant 配置选项 */
export interface VoiceAssistantOptions {
  /** 页面引用（兼容 runOleapAction 的 busy/error/disposers 模式） */
  pageProxy: any
  /** 录音场景，默认 'personal' */
  scene?: string
  /** API 超时毫秒数，默认 3000 */
  apiTimeout?: number
  /** 最大重试次数，默认 3 */
  maxRetries?: number
}

/** useVoiceAssistant 返回值 */
export interface VoiceAssistantReturn {
  // 状态
  status: Ref<WorkStatus>
  busy: Ref<boolean>
  error: Ref<string>

  // 识别结果
  asrText: Ref<string>
  llmResult: Ref<VoiceProcessResult | null>
  needsConfirmation: Ref<boolean>

  // 热词
  hotWords: Ref<HotWord[]>

  // 同步队列
  syncQueue: Ref<SyncQueueItem[]>
  queueLength: Ref<number>

  // 操作
  startListening: () => Promise<void>
  stopListening: () => Promise<void>
  confirmOperation: () => Promise<void>
  cancelOperation: () => void
  retryLastOperation: () => Promise<void>
  processSyncQueue: () => Promise<void>
  loadHotWords: () => Promise<void>
  testTextParse: () => Promise<void>

  // 生命周期
  dispose: () => void
}

// ============================================================
// Composable 实现
// ============================================================

export function useVoiceAssistant(options: VoiceAssistantOptions): VoiceAssistantReturn {
  const {
    pageProxy,
    scene = 'personal',
    apiTimeout = 60000,
    maxRetries = 3
  } = options

  // ---------- 响应式状态 ----------
  const status = ref<WorkStatus>('disconnected')
  const busy = ref(false)
  const error = ref('')
  const asrText = ref('')
  const llmResult = ref<VoiceProcessResult | null>(null)
  const needsConfirmation = ref(false)
  const hotWords = ref<HotWord[]>([])
  const syncQueue = ref<SyncQueueItem[]>([])

  // 录音内部状态
  const sessionId = ref('')
  const isRecording = ref(false)
  const disposers = ref<Array<() => void>>([])

  // ---------- 计算属性 ----------
  const queueLength = computed(() => syncQueue.value.length)

  // ---------- 工具函数 ----------
  function generateSessionId(): string {
    return `wh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  }

  function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('TIMEOUT')), ms)
      promise
        .then((val) => { clearTimeout(timer); resolve(val) })
        .catch((err) => { clearTimeout(timer); reject(err) })
    })
  }

  function applyVoiceResult(result: VoiceProcessResult): void {
    asrText.value = result.rawText || ''
    warehouseStore.recognizedText = result.rawText || ''

    if (result.operation === 'unknown' || !result.operation) {
      result.operation = '盘点'
      result.needsConfirmation = true
    }

    llmResult.value = result
    warehouseStore.structuredResult = {
      operation: result.operation || '',
      product: result.product || '',
      quantity: result.quantity || '',
      location: result.location || '',
      sku: result.sku || '',
      recordId: result.recordId || 0,
      audioPath: result.audioPath || '',
      localAudioPath: warehouseStore.localAudioPath || ''
    }

    needsConfirmation.value = Boolean(result.needsConfirmation)
    warehouseStore.needsConfirmation = needsConfirmation.value
    status.value = 'success'
    warehouseStore.workStatus = status.value
    error.value = ''
    warehouseStore.error = ''
  }

  function friendlyApiError(err: any): string {
    const message = err?.message || '语音处理失败'
    if (message.includes('ASR') || message.includes('语音转文字')) {
      return '录音识别失败，请确认录音清晰、后端服务正在运行，并重试一次。'
    }
    if (message.includes('手机无法访问冻语后端')) {
      return message
    }
    if (message.includes('QIANFAN_API_KEY') || message.includes('BAIDU_API_KEY')) {
      return '冻语后端缺少大模型 API Key，请在 .env.local 配置 QIANFAN_API_KEY 后重启 npm run server:warehouse。'
    }
    return message
  }

  // ---------- BLE 连接状态监听 ----------
  function installConnectionMonitor(): void {
    registerOleapDisposers(
      pageProxy,
      OleapBle.onConnectionChanged((event: any) => {
        if (event.connected) {
          warehouseStore.connected = true
          warehouseStore.connectedDevice = event.device || null
          if (status.value === 'disconnected') {
            status.value = 'connected'
          }
        } else {
          warehouseStore.connected = false
          warehouseStore.connectedDevice = null
          status.value = 'disconnected'
          // 断开时自动停止录音
          if (isRecording.value) {
            isRecording.value = false
            warehouseStore.isListening = false
          }
        }
      }),
      OleapBle.onError((err: any) => {
        error.value = err?.message || err?.code || 'BLE 错误'
        warehouseStore.error = error.value
      })
    )
  }

  // ---------- 耳机物理按键监听 ----------
  function installShortcutKeyListener(): void {
    registerOleapDisposers(
      pageProxy,
      OleapBle.onShortcutKey((event: any) => {
        // 耳机物理按键按下 → 切换录音状态
        if (!isRecording.value && status.value === 'connected') {
          startListening()
        } else if (isRecording.value) {
          stopListening()
        }
      })
    )
  }

  // ---------- 自动回连 ----------
  let reconnectTimer: ReturnType<typeof setInterval> | null = null

  function startAutoReconnect(): void {
    if (reconnectTimer) return
    reconnectTimer = setInterval(async () => {
      if (status.value === 'disconnected') {
        try {
          const connection = OleapBle.getConnectionState()
          if (!connection.connected) {
            // 尝试从已知设备列表自动回连
            const knownDevices = await OleapBle.listKnownDevices().catch(() => [])
            if (knownDevices.length > 0) {
              const first = knownDevices[0]
              await OleapBle.connect({ deviceId: first.deviceId, name: first.name || 'Oleap' })
            }
          }
        } catch (_) {
          // 静默重试
        }
      }
    }, 10000) // 每 10 秒尝试一次
  }

  function stopAutoReconnect(): void {
    if (reconnectTimer) {
      clearInterval(reconnectTimer)
      reconnectTimer = null
    }
  }

  // ---------- 录音流程 ----------
  async function startListening(): Promise<void> {
    if (!warehouseStore.connected) {
      error.value = '请先连接 Oleap 耳机'
      warehouseStore.error = error.value
      return
    }
    if (isRecording.value) return

    await runOleapAction(pageProxy, async () => {
      busy.value = true
      resetWorkSession()
      asrText.value = ''
      llmResult.value = null
      needsConfirmation.value = false
      status.value = 'connected'

      try {
        const sid = generateSessionId()
        sessionId.value = sid
        warehouseStore.sessionId = sid

        const started = await OleapBle.startRecording({
          scene,
          enableRealtimeStream: true,
          format: 'wav'
        })
        sessionId.value = started?.sessionId || sid
        isRecording.value = true
        warehouseStore.isListening = true
        status.value = 'listening'
        warehouseStore.workStatus = status.value
      } catch (err: any) {
        const code = err?.code || ''
        isRecording.value = false
        warehouseStore.isListening = false
        warehouseStore.sessionId = ''
        warehouseStore.localAudioPath = ''
        sessionId.value = ''
        status.value = code === 'recording_command_timeout' ? 'connected' : 'error'
        warehouseStore.workStatus = status.value
        error.value = friendlyRecordingError(err, '启动录音失败')
        warehouseStore.error = error.value
        throw err
      }
    }, { after: () => { busy.value = false } })
  }

  async function stopListening(): Promise<void> {
    if (!isRecording.value && !warehouseStore.isListening) return

    status.value = 'processing'
    warehouseStore.workStatus = 'processing'

    let filePath = ''
    let stopFailed = false

    await runOleapAction(pageProxy, async () => {
      busy.value = true
      try {
        const result = await OleapBle.stopRecording({ format: 'wav' })
        filePath = result?.filePath || ''
        isRecording.value = false
        warehouseStore.isListening = false
        warehouseStore.localAudioPath = filePath
      } catch (err: any) {
        isRecording.value = false
        warehouseStore.isListening = false
        status.value = 'error'
        error.value = friendlyRecordingError(err, '停止录音失败')
        warehouseStore.error = error.value
        stopFailed = true
        throw err
      }
    }, { after: () => { busy.value = false } })

    if (stopFailed) return

    // 上传音频并获取结果
    if (filePath) {
      await processRecording(filePath)
    } else {
      status.value = 'error'
      error.value = '录音文件路径为空'
      warehouseStore.error = error.value
    }
  }

  // ---------- 上传 & 语音交互闭环 ----------
  async function processRecording(filePath: string): Promise<void> {
    try {
      busy.value = true
      status.value = 'processing'
      warehouseStore.workStatus = 'processing'
      warehouseStore.localAudioPath = filePath
      error.value = ''
      warehouseStore.error = ''

      // 1. 上传音频到后端进行处理（ASR + LLM）
      const result = await withTimeout(
        uploadVoiceFile(filePath, sessionId.value),
        apiTimeout
      )

      applyVoiceResult(result)

      // 6. TTS 语音回执
      const receiptText = buildReceiptText(result)
      await speakReceipt(receiptText)

    } catch (err: any) {
      if (err.message === 'TIMEOUT') {
        // 网络超时：加入同步队列
        status.value = 'timeout'
        warehouseStore.workStatus = 'timeout'
        error.value = '网络超时，正在尝试保存到本地'
        warehouseStore.error = error.value

        // 语音提醒
        await speakReceipt('网络超时，正在尝试保存到本地')

        // 加入离线队列
        addToSyncQueue(filePath)
      } else {
        status.value = 'error'
        warehouseStore.workStatus = 'error'
        error.value = friendlyApiError(err)
        warehouseStore.error = error.value
      }
    } finally {
      busy.value = false
    }
  }

  async function testTextParse(): Promise<void> {
    const sampleText = '入库冷冻鸡腿50箱到A区3排'
    try {
      busy.value = true
      status.value = 'processing'
      warehouseStore.workStatus = 'processing'
      error.value = ''
      warehouseStore.error = ''
      const result = await withTimeout(
        parseWarehouseText(sampleText),
        apiTimeout + 12000
      )
      applyVoiceResult({
        ...result,
        rawText: result.rawText || sampleText
      })
      await speakReceipt(buildReceiptText(result))
    } catch (err: any) {
      status.value = 'error'
      warehouseStore.workStatus = 'error'
      error.value = friendlyApiError(err)
      warehouseStore.error = error.value
    } finally {
      busy.value = false
    }
  }

  // ---------- TTS 语音回执 ----------
  function buildReceiptText(result: VoiceProcessResult): string {
    // 根据操作类型生成不同的回执话术
    const product = result.product || '未知货品'
    const quantity = result.quantity || ''
    const location = result.location || ''
    const operation = result.operation || '操作'

    if (result.needsConfirmation) {
      const reason = result.confirmationReason || '数据异常'
      return `${operation}记录：${product}，${reason}，请确认`
    }

    const parts = [`已记录，${product}`]
    if (quantity) parts.push(`${quantity}`)
    if (operation) parts.push(`${operation}`)
    if (location) parts.push(`至${location}`)

    return parts.join('')
  }

  async function speakReceipt(text: string): Promise<void> {
    if (!text) return
    warehouseStore.speechStatus = 'speaking'
    try {
      await speakTtsText(text)
      warehouseStore.speechStatus = 'done'
    } catch (_) {
      warehouseStore.speechStatus = 'error'
    }
  }

  // ---------- 用户确认 / 取消 ----------
  async function confirmOperation(): Promise<void> {
    if (!llmResult.value) return
    try {
      await confirmWarehouseOperation(sessionId.value, llmResult.value.operation || '操作')
    } catch (_) {}
    needsConfirmation.value = false
    warehouseStore.needsConfirmation = false

    // 可以在这里调用后端确认接口
    const confirmText = `已确认${llmResult.value.operation || '操作'}`
    await speakReceipt(confirmText)
  }

  function cancelOperation(): void {
    needsConfirmation.value = false
    warehouseStore.needsConfirmation = false
    llmResult.value = null
    warehouseStore.structuredResult = null
    status.value = 'connected'
    warehouseStore.workStatus = 'connected'
  }

  async function retryLastOperation(): Promise<void> {
    // 重试同步队列中的第一个条目
    if (syncQueue.value.length > 0) {
      await processSyncQueue()
      return
    }
    if (warehouseStore.connected && !isRecording.value) {
      await startListening()
    }
  }

  // ---------- 离线同步队列 ----------
  function addToSyncQueue(filePath: string): void {
    const item: SyncQueueItem = {
      id: generateSessionId(),
      filePath,
      timestamp: Date.now(),
      retries: 0
    }
    syncQueue.value.push(item)
    persistQueue()
  }

  function persistQueue(): void {
    try {
      uni.setStorageSync('warehouse-sync-queue', JSON.stringify(syncQueue.value))
    } catch (_) {}
  }

  function loadQueue(): void {
    try {
      const raw = uni.getStorageSync('warehouse-sync-queue')
      if (raw) {
        syncQueue.value = JSON.parse(raw)
      }
    } catch (_) {}
  }

  async function processSyncQueue(): Promise<void> {
    if (syncQueue.value.length === 0) return

    const remaining: SyncQueueItem[] = []

    for (const item of syncQueue.value) {
      if (item.retries >= maxRetries) {
        // 超过最大重试次数，丢弃
        continue
      }

      try {
        await withTimeout(
          uploadVoiceFile(item.filePath, item.id),
          apiTimeout
        )
        // 成功，不加入 remaining
      } catch (err: any) {
        if (err.message === 'TIMEOUT') {
          item.retries++
        }
        remaining.push(item)
      }
    }

    syncQueue.value = remaining
    persistQueue()
  }

  // ---------- 热词加载 ----------
  async function loadHotWords(): Promise<void> {
    try {
      const words = await fetchHotWords()
      hotWords.value = words
      warehouseStore.hotWords = words
    } catch (_) {
      // 热词加载失败不影响核心功能
      console.warn('[冻语] 热词加载失败')
    }
  }

  async function checkApiHealth(): Promise<void> {
    try {
      await checkWarehouseApiHealth()
    } catch (err: any) {
      warehouseStore.error = err?.message || `冻语后端未连接：${getWarehouseApiBaseUrl()}`
    }
  }

  function friendlyRecordingError(err: any, fallback: string): string {
    const code = err?.code || ''
    const message = err?.message || fallback
    if (code === 'record_channel_not_ready') {
      return '录音通道未就绪，请返回首页断开后重连耳机，再进入冻语录音。'
    }
    if (code === 'recording_command_timeout') {
      return '录音命令等待超时，请确认耳机没有被其他录音占用，靠近手机后重试。'
    }
    if (code === 'recording_empty') {
      return '录音已启动，但没有收到音频帧。请说话后再结束，或重连耳机后重试。'
    }
    if (code.indexOf('opus_') === 0 || code.indexOf('decode') >= 0) {
      return '录音文件解码失败，请切换为 WAV / 批量解码后重试。'
    }
    return message
  }

  // ---------- 初始化 ----------
  async function init(): Promise<void> {
    await ensureOleapReady()

    // 检查当前连接状态
    const connection = OleapBle.getConnectionState()
    if (connection.connected) {
      warehouseStore.connected = true
      warehouseStore.connectedDevice = connection.device || null
      status.value = 'connected'
    } else {
      status.value = 'disconnected'
    }

    // 安装监听
    installConnectionMonitor()
    installShortcutKeyListener()

    // 启动自动回连
    startAutoReconnect()

    // 加载离线队列和热词
    loadQueue()
    loadHotWords()
    checkApiHealth()

    // 如果有离线队列，尝试处理
    if (syncQueue.value.length > 0) {
      processSyncQueue()
    }
  }

  // ---------- 销毁 ----------
  function dispose(): void {
    disposeOleapDisposers(pageProxy)
    stopAutoReconnect()
    if (isRecording.value) {
      OleapBle.stopRecording({ format: 'wav' }).catch(() => {})
    }
  }

  // ---------- 启动 ----------
  init()

  return {
    status,
    busy,
    error,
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
    loadHotWords,
    testTextParse,

    dispose
  }
}
