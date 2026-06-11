/**
 * TTS 语音合成服务 —— 阿里云语音合成 / uni-app plus.speech 降级
 *
 * 接入流程（生产）：
 *   1. 阿里云智能语音交互控制台 → 创建项目 → 获取 AppKey
 *   2. .env 填入 ALIYUN_TTS_APP_KEY + ALIYUN_TTS_TOKEN
 *   3. 可选自定义音色（冷库嘈杂环境 → 推荐"客服女声"或"新闻男声"）
 *
 * 降级策略：
 *   - 无 API Key → 返回 { url: null, text }，由 uni-app 端 plus.speech.speak() 合成
 *   - API 调用失败 → 自动降级返回纯文本，不阻断主流程
 *
 * 用法：
 *   import { synthesize } from './tts-service.js'
 *   const { url, text, format } = await synthesize('已记录，冷冻鸡腿入库30箱到A区')
 *   // 有 url → uni.createInnerAudioContext({ src: url }) 播放
 *   // 无 url → plus.speech.speak({ text }) 本地合成
 */

// ═══════════════════════════════════════════════════════════
// 冷库场景音色预设
// ═══════════════════════════════════════════════════════════

/**
 * 冷库推荐音色（嘈杂环境高辨识度）
 *
 * 阿里云语音合成音色 ID 参考：
 *   xiaoyun   — 客服女声（清晰，推荐冷库使用）
 *   xiaogang  — 客服男声（低沉，穿透力强）
 *   ruoxi     — 温柔女声（盘点/查询场景）
 *   详情: https://help.aliyun.com/document_detail/84435.html
 */
const COLD_STORAGE_VOICE = process.env.TTS_VOICE_ID || 'xiaoyun'

/** 音频格式 */
const AUDIO_FORMAT = process.env.TTS_AUDIO_FORMAT || 'mp3'

/** 语速（0.8~1.2，冷库场景建议 1.0 正常速度） */
const SPEECH_RATE = Number(process.env.TTS_SPEECH_RATE) || 1.0

// ═══════════════════════════════════════════════════════════
// 主入口
// ═══════════════════════════════════════════════════════════

/**
 * 将文本合成为语音，返回音频 URL 或纯文本（供客户端本地 TTS）
 *
 * 入参文本通常来自：
 *   - stock/check → buildTTSText() → "已记录，冷冻鸡腿入库30箱"
 *   - stock/query → "冷冻鸡腿当前库存80箱，位于A区"
 *   - stock/report → Markdown 报告摘要文本
 *
 * @param {string} text       待合成文本（中文，≤ 300 字）
 * @param {{ voice?: string, format?: string, rate?: number }} [opts]
 * @returns {Promise<{ url: string|null, text: string, format: string, source: 'aliyun'|'local' }>}
 *
 * @example
 *   // 正常合成
 *   const tts = await synthesize('已记录，冷冻鸡腿入库30箱到A区')
 *   if (tts.url) uni.createInnerAudioContext({ src: tts.url }).play()
 *   // 降级
 *   if (!tts.url) plus.speech.speak({ text: tts.text })
 */
export async function synthesize(text, opts = {}) {
  // ── 入参校验 ──
  if (!text || typeof text !== 'string' || text.trim().length === 0) {
    throw new Error('[tts-service] text 参数不能为空')
  }

  // 超长文本截断（阿里云单次 ≤ 300 字）
  const maxLen = 300
  const trimmed = text.length > maxLen
    ? text.slice(0, maxLen - 3) + '...'
    : text

  // ── 生产路径：阿里云语音合成 ──
  const appKey = process.env.ALIYUN_TTS_APP_KEY
  const token  = process.env.ALIYUN_TTS_TOKEN

  if (appKey && token) {
    try {
      const url = await callAliyunTTS(trimmed, appKey, token, {
        voice: opts.voice || COLD_STORAGE_VOICE,
        format: opts.format || AUDIO_FORMAT,
        rate: opts.rate || SPEECH_RATE
      })
      return {
        url,
        text: trimmed,
        format: opts.format || AUDIO_FORMAT,
        source: 'aliyun'
      }
    } catch (err) {
      console.error('[tts-service] 阿里云 TTS 调用失败，降级为本地合成:', err.message)
      // 降级：返回纯文本，由客户端执行本地 TTS
    }
  }

  // ── 降级：纯文本（uni-app 端 plus.speech.speak / uni.createInnerAudioContext）──
  return {
    url: null,
    text: trimmed,
    format: 'text',
    source: 'local'
  }
}

// ═══════════════════════════════════════════════════════════
// 内部实现
// ═══════════════════════════════════════════════════════════

/**
 * 阿里云语音合成（生产实现预留）
 *
 * 调用阿里云智能语音交互 TTS REST API：
 *   POST https://nls-gateway-cn-shanghai.aliyuncs.com/stream/v1/tts
 *
 * 返回合成后的 MP3/WAV 音频下载 URL。
 *
 * @param {string} text        合成文本
 * @param {string} appKey      阿里云项目 AppKey
 * @param {string} token       STS Token
 * @param {{ voice: string, format: string, rate: number }} opts
 * @returns {Promise<string>}  音频 URL（临时签名 URL，有效期 1 小时）
 */
async function callAliyunTTS(text, appKey, token, opts) {
  // ═══ 生产实现（解除注释并安装 SDK 后生效）═══
  //
  // // 方式 A：阿里云 REST API（推荐，无需额外 SDK）
  // const endpoint = process.env.ALIYUN_TTS_ENDPOINT
  //   || 'https://nls-gateway-cn-shanghai.aliyuncs.com/stream/v1/tts'
  //
  // const params = new URLSearchParams({
  //   appkey: appKey,
  //   token: token,
  //   text: text,
  //   format: opts.format,
  //   voice: opts.voice,
  //   speech_rate: String(opts.rate),
  //   volume: '50'                       // 冷库建议 60，避免刺耳
  // })
  //
  // const resp = await fetch(`${endpoint}?${params}`, { method: 'GET' })
  // if (!resp.ok) {
  //   const errBody = await resp.text()
  //   throw new Error(`阿里云 TTS API 返回 ${resp.status}: ${errBody}`)
  // }
  //
  // // 返回二进制音频 → 转 base64 data URL（uni-app 直接播放）
  // const audioBuf = Buffer.from(await resp.arrayBuffer())
  // const base64 = audioBuf.toString('base64')
  // return `data:audio/${opts.format};base64,${base64}`
  //
  // // 方式 B：NLS Node.js SDK
  // // const SpeechSynthesizer = require('@alicloud/nls-sdk-node')
  // // const client = new SpeechSynthesizer({ appKey, token })
  // // client.setParam('voice', opts.voice)
  // // client.setParam('format', opts.format)
  // // client.setParam('speech_rate', opts.rate)
  // // const result = await client.synthesize(text)
  // // client.close()
  // // return result.audioUrl
  //
  // ═══════════════════════════════════════

  throw new Error(
    '阿里云 TTS 尚未配置。生产部署步骤:\n' +
    '  1. 阿里云控制台 → 智能语音交互 → 创建 TTS 项目\n' +
    '  2. .env 填入 ALIYUN_TTS_APP_KEY + ALIYUN_TTS_TOKEN\n' +
    '  3. 取消上方注释，或调用 REST API 端点'
  )
}
