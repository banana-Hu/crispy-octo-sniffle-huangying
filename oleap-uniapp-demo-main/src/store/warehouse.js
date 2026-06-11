/**
 * warehouseStore — 冷库语音助手「冻语」全局响应式状态
 *
 * 使用 Vue3 reactive() 提供跨组件状态共享，
 * 与项目现有的 BLE SDK 模式兼容，无需引入 Pinia。
 */
import { reactive } from 'vue'

export const warehouseStore = reactive({
  // ---------- 连接状态 ----------
  /** @type {boolean} 耳机是否已连接 */
  connected: false,
  /** @type {{ deviceId?: string, name?: string } | null} */
  connectedDevice: null,

  // ---------- 工作台状态 ----------
  /** @type {'disconnected' | 'connected' | 'listening' | 'processing' | 'success' | 'error' | 'timeout'} */
  workStatus: 'disconnected',

  // ---------- 录音 / 监听 ----------
  /** @type {boolean} */
  isListening: false,
  /** @type {string} */
  sessionId: '',
  /** @type {string} 最近一次真机录音文件路径 */
  localAudioPath: '',

  // ---------- ASR 识别 ----------
  /** @type {string} */
  recognizedText: '',

  // ---------- LLM 结构化结果 ----------
  /** @type {{ operation?: string, product?: string, quantity?: string, location?: string, sku?: string, recordId?: number, audioPath?: string, localAudioPath?: string } | null} */
  structuredResult: null,

  // ---------- 确认状态 ----------
  /** @type {boolean} 是否需要用户确认 */
  needsConfirmation: false,

  // ---------- TTS 播报 ----------
  /** @type {'idle' | 'speaking' | 'done' | 'error'} */
  speechStatus: 'idle',

  // ---------- 热词 ----------
  /** @type {Array<{ word: string, category?: string, weight?: number }>} */
  hotWords: [],

  // ---------- 离线队列长度 ----------
  /** @type {number} */
  pendingSyncCount: 0,

  // ---------- 错误 ----------
  /** @type {string} */
  error: ''
})

/**
 * 重置当前工作会话（开始新一轮录音时调用）
 */
export function resetWorkSession() {
  warehouseStore.recognizedText = ''
  warehouseStore.structuredResult = null
  warehouseStore.needsConfirmation = false
  warehouseStore.speechStatus = 'idle'
  warehouseStore.error = ''
  warehouseStore.sessionId = ''
  warehouseStore.localAudioPath = ''
}
