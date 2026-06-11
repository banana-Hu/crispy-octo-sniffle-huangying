/**
 * warehouse-api — 冷库语音助手「冻语」后端 API 服务
 *
 * 接口：
 *   POST /api/voice-process    — 上传录音，获取 ASR + LLM 结构化结果
 *   GET  /api/warehouse/hot-words — 拉取冷库专用热词表
 *   POST /api/warehouse/tts     — TTS 语音合成（回退方案）
 *   POST /api/warehouse/confirm — 确认异常操作
 *
 * 后端服务地址，局域网联调时改为实际 IP
 */
const BASE_URL = 'http://10.153.128.232:3000'

function apiBaseUrl() {
  try {
    return uni.getStorageSync('warehouse-api-base-url') || BASE_URL
  } catch (_) {
    return BASE_URL
  }
}

export function getWarehouseApiBaseUrl() {
  return apiBaseUrl()
}

function apiConnectionError() {
  return `手机无法访问冻语后端 ${apiBaseUrl()}。请确认电脑已运行 npm run server:warehouse，手机和电脑在同一 Wi-Fi，且该 IP 是电脑局域网地址。`
}

function parseResponseBody(raw) {
  if (typeof raw === 'string') {
    return JSON.parse(raw)
  }
  return raw || {}
}

export function checkWarehouseApiHealth() {
  return new Promise((resolve, reject) => {
    uni.request({
      url: `${apiBaseUrl()}/api/health`,
      method: 'GET',
      timeout: 3000,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data?.ok) {
          resolve(res.data)
        } else {
          reject(new Error(res.data?.message || `冻语后端异常 HTTP ${res.statusCode}`))
        }
      },
      fail(err) {
        const detail = err?.errMsg ? ` 原因：${err.errMsg}` : ''
        reject(new Error(`${apiConnectionError()}${detail}`))
      }
    })
  })
}

export function parseWarehouseText(text) {
  return new Promise((resolve, reject) => {
    uni.request({
      url: `${apiBaseUrl()}/api/warehouse/parse-text`,
      method: 'POST',
      data: { text },
      timeout: 15000,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data?.ok) {
          resolve(res.data.data)
        } else {
          reject(new Error(res.data?.message || res.data?.error || `HTTP ${res.statusCode}`))
        }
      },
      fail() {
        reject(new Error(apiConnectionError()))
      }
    })
  })
}

export function fetchWarehouseRecords(limit = 50) {
  return new Promise((resolve, reject) => {
    uni.request({
      url: `${apiBaseUrl()}/api/warehouse/records?limit=${encodeURIComponent(limit)}`,
      method: 'GET',
      timeout: 8000,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data?.ok) {
          resolve(res.data.data || [])
        } else {
          reject(new Error(res.data?.message || res.data?.error || `HTTP ${res.statusCode}`))
        }
      },
      fail() {
        reject(new Error(apiConnectionError()))
      }
    })
  })
}

// ============================================================
// 类型定义（JSDoc 注释）
// ============================================================

/**
 * @typedef {Object} VoiceProcessResult
 * @property {string} rawText - ASR 原始识别文本
 * @property {string} operation - 操作类型：入库 | 出库 | 盘点 | 移库 | 报损
 * @property {string} product - 货品名称
 * @property {string} quantity - 数量
 * @property {string} location - 位置（如 A区3排）
 * @property {string} sku - SKU 编码
 * @property {boolean} needsConfirmation - 是否需要确认
 * @property {string} confirmationReason - 确认原因
 * @property {string} speechText - TTS 播报文本
 * @property {number} recordId - 后端数据库记录 ID
 * @property {string} audioPath - 后端保存的录音文件路径
 */

/**
 * @typedef {Object} HotWord
 * @property {string} word - 热词
 * @property {string} category - 分类
 * @property {number} weight - 权重
 */

// ============================================================
// 1. 语音处理（上传音频文件 → ASR + LLM）
// ============================================================

/**
 * 上传录音文件到后端进行语音识别和 LLM 结构化解析。
 *
 * POST /api/voice-process
 * Content-Type: multipart/form-data
 *
 * Body:
 *   - audio: File (WAV)
 *   - sessionId: string
 *
 * 响应:
 * {
 *   ok: true,
 *   data: {
 *     rawText: "入库冷冻鸡腿50箱到A区3排",
 *     operation: "入库",
 *     product: "冷冻鸡腿",
 *     quantity: "50箱",
 *     location: "A区3排",
 *     sku: "FZJT-001",
 *     needsConfirmation: false,
 *     confirmationReason: "",
 *     speechText: "已记录，冷冻鸡腿入库50箱至A区3排"
 *   }
 * }
 *
 * @param {string} filePath - 本地录音文件路径
 * @param {string} sessionId - 会话 ID
 * @returns {Promise<VoiceProcessResult>}
 */
export function uploadVoiceFile(filePath, sessionId) {
  return new Promise((resolve, reject) => {
    // 真机路径转换
    let resolvedPath = filePath
    if (
      typeof plus !== 'undefined' &&
      plus.io &&
      typeof filePath === 'string' &&
      filePath.startsWith('/static/')
    ) {
      resolvedPath = plus.io.convertLocalFileSystemURL(filePath)
    }

    uni.uploadFile({
      url: `${apiBaseUrl()}/api/voice-process`,
      filePath: resolvedPath,
      name: 'audio',
      formData: {
        sessionId: sessionId || ''
      },
      success(res) {
        let body
        try {
          body = parseResponseBody(res.data)
        } catch {
          reject(new Error('服务器返回格式错误'))
          return
        }
        if (res.statusCode >= 200 && res.statusCode < 300 && body.ok) {
          resolve(body.data)
        } else {
          reject(new Error(body.message || body.error || `HTTP ${res.statusCode}`))
        }
      },
      fail() {
        reject(new Error(apiConnectionError()))
      }
    })
  })
}

// ============================================================
// 2. 拉取冷库专用热词表
// ============================================================

/**
 * 拉取当前仓库的冷库专用热词表。
 *
 * GET /api/warehouse/hot-words
 *
 * 响应:
 * {
 *   ok: true,
 *   data: [
 *     { word: "冷冻鸡腿", category: "货品", weight: 100 },
 *     { word: "胰岛素", category: "药品", weight: 95 },
 *     { word: "A区3排", category: "库位", weight: 90 },
 *     ...
 *   ]
 * }
 *
 * @returns {Promise<HotWord[]>}
 */
export function fetchHotWords() {
  return new Promise((resolve, reject) => {
    uni.request({
      url: `${apiBaseUrl()}/api/warehouse/hot-words`,
      method: 'GET',
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data?.ok) {
          resolve(res.data.data || [])
        } else {
          reject(new Error(res.data?.message || `HTTP ${res.statusCode}`))
        }
      },
      fail() {
        reject(new Error(apiConnectionError()))
      }
    })
  })
}

// ============================================================
// 3. TTS 语音合成
// ============================================================

/**
 * TTS 语音播报。
 *
 * 优先使用 plus.speech.speak()（App 原生 TTS 引擎），
 * 不可用时回退到后端 TTS 接口 → uni.createInnerAudioContext()。
 *
 * @param {string} text - 要播报的文本
 * @returns {Promise<void>}
 */
export function speakTtsText(text) {
  return new Promise((resolve, _reject) => {
    if (!text) {
      resolve()
      return
    }

    // 优先: plus.speech (仅 App 端可用)
    // #ifdef APP-PLUS
    if (typeof plus !== 'undefined' && plus.speech) {
      plus.speech.speak(text, {
        onend() { resolve() },
        onerror(err) {
          console.warn('[冻语] plus.speech 播报失败，回退:', err)
          fallbackTts(text, resolve)
        }
      })
      return
    }
    // #endif

    // 回退方案
    fallbackTts(text, resolve)
  })
}

/**
 * 回退 TTS：POST /api/warehouse/tts → 获取音频 URL → innerAudioContext 播放
 */
function fallbackTts(text, resolve) {
  uni.request({
    url: `${apiBaseUrl()}/api/warehouse/tts`,
    method: 'POST',
    data: { text },
    success(res) {
      if (res.statusCode >= 200 && res.statusCode < 300 && res.data?.audioUrl) {
        const audio = uni.createInnerAudioContext()
        audio.src = res.data.audioUrl
        audio.onEnded(() => resolve())
        audio.onError((err) => {
          console.warn('[冻语] 音频播放失败:', err)
          resolve() // 不阻塞流程
        })
        audio.play()
      } else {
        resolve() // 无 TTS 可用时静默完成
      }
    },
    fail() {
      resolve() // 网络不可用时静默完成
    }
  })
}

// ============================================================
// 4. 确认异常操作
// ============================================================

/**
 * 用户确认异常操作后通知后端。
 *
 * POST /api/warehouse/confirm
 * Body: { sessionId, operation, confirmed: true }
 *
 * @param {string} sessionId
 * @param {string} operation
 * @returns {Promise<void>}
 */
export function confirmOperation(sessionId, operation) {
  return new Promise((resolve, reject) => {
    uni.request({
      url: `${apiBaseUrl()}/api/warehouse/confirm`,
      method: 'POST',
      data: {
        sessionId,
        operation,
        confirmed: true
      },
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve()
        } else {
          reject(new Error(res.data?.message || `HTTP ${res.statusCode}`))
        }
      },
      fail() {
        reject(new Error(apiConnectionError()))
      }
    })
  })
}
