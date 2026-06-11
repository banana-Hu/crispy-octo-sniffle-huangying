/**
 * ASR 语音识别服务 —— 阿里云一句话识别 + 冷库热词表挂载
 *
 * 接入流程（生产）：
 *   1. 阿里云智能语音交互控制台 → 创建项目 → 获取 AppKey
 *   2. RAM 授权 STS 临时 Token / 或 AccessKey 生成 Token
 *   3. .env 填入 ALIYUN_ASR_APP_KEY + ALIYUN_ASR_TOKEN
 *   4. 控制台上传 data/frozen-hotwords.json 为自定义热词表，获取 vocabularyId
 *
 * 降级策略：
 *   无 API Key → 自动走内置 Mock（冷库场景语料 + 热词增强模拟）
 *
 * 用法：
 *   import { recognize } from './asr-service.js'
 *   const { text, confidence } = await recognize('/path/to/audio.opus')
 *   const { text, confidence } = await recognize(audioBuffer)
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// ── 路径常量 ──
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const HOTWORDS_PATH = path.resolve(__dirname, '../../data/frozen-hotwords.json')

// ── 热词缓存 ──
let _hotwords = null

/**
 * 加载冷库热词表（扁平化为字符串数组，供 ASR SDK vocabulary 参数）
 * @returns {string[]} 如 ['入库','出库','冷冻鸡腿','A区',...]
 */
export function loadHotwords() {
  if (_hotwords) return _hotwords
  try {
    const raw = fs.readFileSync(HOTWORDS_PATH, 'utf-8')
    const data = JSON.parse(raw)
    _hotwords = []
    for (const category of Object.values(data.categories)) {
      _hotwords.push(...category.words)
    }
  } catch (err) {
    console.warn('[asr-service] 热词表加载失败，使用空列表:', err.message)
    _hotwords = []
  }
  return _hotwords
}

// ── Mock 冷库语料（覆盖入库/出库/盘点/查询/异常场景）──
const MOCK_TEXTS = [
  // 入库
  '冷冻鸡腿入库三十箱到A区一排二层',
  '猪蹄进货了五十箱放A区一层',
  '虾仁入库二十箱B区',
  '疫苗入库十盒到C区医药冷库',
  '巴沙鱼入库十五箱到B区二排',
  '冷冻蔬菜入库两百箱到B区',
  '冰淇淋入库五十箱到D区',
  // 出库
  '从A区拿五箱鸡腿发货',
  '出库了二十箱速冻水饺D区取走',
  'B区带鱼拿走八箱',
  '冷冻牛肉出库五箱发货',
  // 盘点查询
  '鸡腿还有多少库存',
  '查一下虾仁剩多少',
  '盘点A区所有冷冻肉类',
  '疫苗现在库存多少',
  // 异常边界
  '冷冻鸡腿出库一百箱',           // 可能超量（库存不足）
  '胰岛素放到B区水产冷库',         // 库位冲突
  '冷冻鸡腿入库三百箱',           // 异常入库量（远超历史均值）
]

/**
 * 语音识别（主入口）
 *
 * 自动检测输入类型：
 *   - string → 视为音频文件路径，读取后识别
 *   - Buffer → 直接识别
 *
 * @param {string|Buffer} input     音频文件路径 或 音频 Buffer
 * @param {{ vocabularyId?: string, sampleRate?: number }} [opts] 可选参数
 * @returns {Promise<{ text: string, confidence: number, latencyMs: number }>}
 *
 * @example
 *   // 文件路径
 *   const result = await recognize('./recordings/inbound-001.opus')
 *
 *   // Buffer（Fastify multipart 上传）
 *   const chunks = []; for await (const c of part.file) chunks.push(c)
 *   const result = await recognize(Buffer.concat(chunks))
 */
export async function recognize(input, opts = {}) {
  // ── 输入归一化：路径 → Buffer ──
  let audioBuf
  if (typeof input === 'string') {
    try {
      audioBuf = fs.readFileSync(input)
    } catch (err) {
      throw new Error(`[asr-service] 音频文件读取失败: ${input} — ${err.message}`)
    }
  } else if (Buffer.isBuffer(input)) {
    audioBuf = input
  } else {
    throw new TypeError('[asr-service] input 须为文件路径(string) 或 Buffer')
  }

  if (!audioBuf || audioBuf.length === 0) {
    throw new Error('[asr-service] 音频数据为空')
  }

  // ── 生产路径：阿里云一句话识别 ──
  const appKey = process.env.ALIYUN_ASR_APP_KEY
  const token  = process.env.ALIYUN_ASR_TOKEN

  if (appKey && token) {
    try {
      return await callAliyunASR(audioBuf, appKey, token, opts)
    } catch (err) {
      console.error('[asr-service] 阿里云 ASR 调用失败，降级到 Mock:', err.message)
      // 降级到 Mock（不中断主流程）
    }
  }

  // ── MVP Mock 模式 ──
  return mockRecognize(audioBuf, opts)
}

// ═══════════════════════════════════════════════════════════
// 内部实现
// ═══════════════════════════════════════════════════════════

/**
 * Mock 识别（开发/演示用）
 *
 * 根据音频 Buffer 长度伪随机选取语料，模拟热词挂载后的高准确率。
 * 同一音频长度 → 始终返回同一语料，便于调试复现。
 */
function mockRecognize(audioBuf, opts) {
  const hotwords = loadHotwords()
  const idx = audioBuf.length % MOCK_TEXTS.length
  const baseConf = 0.86 + Math.random() * 0.06

  // 有热词表时置信度 +5%
  const vocabBoost = (opts.vocabularyId || hotwords.length > 0) ? 0.05 : 0

  return {
    text: MOCK_TEXTS[idx],
    confidence: Math.min(baseConf + vocabBoost, 0.99),
    latencyMs: 200 + Math.floor(Math.random() * 150)
  }
}

/**
 * 阿里云一句话识别（生产实现预留）
 *
 * 依赖: npm install @alicloud/nls-sdk-node
 *
 * @param {Buffer} audioBuf      PCM/OPUS 音频数据
 * @param {string} appKey        阿里云项目 AppKey
 * @param {string} token         STS Token
 * @param {{ vocabularyId?: string, sampleRate?: number }} opts
 * @returns {Promise<{ text: string, confidence: number, latencyMs: number }>}
 */
async function callAliyunASR(audioBuf, appKey, token, opts) {
  // ═══ 生产实现（解除注释并安装 SDK 后生效）═══
  //
  // const SpeechRecognizer = require('@alicloud/nls-sdk-node')
  // const client = new SpeechRecognizer({
  //   appKey,
  //   token,
  //   format: 'opus',                     // Oleap 耳机输出 OPUS
  //   sampleRate: opts.sampleRate || 16000
  // })
  //
  // // 挂载热词表（提升冷库专有名词识别率）
  // if (opts.vocabularyId) {
  //   client.setParam('vocabulary_id', opts.vocabularyId)
  // }
  //
  // const result = await client.recognize(audioBuf)
  // client.close()
  //
  // return {
  //   text: result.text,
  //   confidence: result.confidence || 0.9,
  //   latencyMs: result.latency || 300
  // }
  //
  // ═══════════════════════════════════════

  throw new Error(
    '阿里云 ASR SDK 未安装。请执行:\n' +
    '  npm install @alicloud/nls-sdk-node\n' +
    '并在 .env 中填入 ALIYUN_ASR_APP_KEY 和 ALIYUN_ASR_TOKEN'
  )
}

/** @deprecated 请使用 loadHotwords，保留此别名以兼容旧调用方 */
export const getHotwords = loadHotwords

/** @deprecated 请使用 recognize，保留此别名以兼容旧调用方 */
export const speechToText = recognize
