/**
 * 维修手册语音查询路由
 *
 * POST /api/manual/query    multipart/form-data（audio 字段） 或 application/json（text 字段）
 * GET  /api/manual/catalog  全量车型配件目录
 *
 * 全链路：音频上传 → ASR（mock） → 指令解析 → 数据库查询 → TTS文案
 */

import { parseVoiceCommand } from '../services/voice-command-parser.js'
import { query as queryManual, queryByEngine, getCatalog } from '../services/manual-database.js'
import { toSpeechText } from '../services/tts-adapter.js'

// ── Mock ASR：模拟讯飞/百度语音转写 ──
//     生产环境替换为真实 SDK，只需替换此函数体
const MOCK_QUERIES = [
  '查询22款迈腾火花塞扭矩',
  '帮我查一下2023款凯美瑞机滤扭矩',
  '雅阁轮胎螺母扭矩是多少',
  '日产轩逸电瓶拆装规范',
  'EA888火花塞扭矩',
  '查询比亚迪秦PLUS轮胎螺母扭矩',
  '凯美瑞火花塞扭矩'
]

function mockASR(audioBuffer) {
  return MOCK_QUERIES[audioBuffer.length % MOCK_QUERIES.length]
}

// ═══════════════════════════════════════════════════════════
// 路由注册
// ═══════════════════════════════════════════════════════════

export async function manualRoutes(app) {
  /**
   * POST /api/manual/query
   */
  app.post('/api/manual/query', async (request, reply) => {
    let rawQuery = ''

    // ── 双模式：multipart 音频 或 JSON 直传文本 ──
    const ct = request.headers['content-type'] || ''

    if (ct.includes('multipart/form-data')) {
      // 模式A：音频文件上传 → 内存接收，不落地
      let part
      try { part = await request.file() } catch (_) { /* 非 multipart 或无文件 */ }

      if (!part) {
        return reply.code(400).send({
          success: false,
          error: 'audio_file_missing',
          message: '请使用字段名 audio 上传音频文件'
        })
      }

      const chunks = []
      for await (const chunk of part.file) {
        chunks.push(chunk)
      }
      const audioBuf = Buffer.concat(chunks)

      // 调用 ASR（当前 mock，后续替换真实 SDK）
      rawQuery = mockASR(audioBuf)
    } else if (ct.includes('application/json')) {
      // 模式B：已转写文本直传（App 端走完 /api/audio/upload 后使用）
      const body = request.body || {}
      rawQuery = body.text || body.rawQuery || ''
    } else {
      // 兜底尝试 JSON body
      const body = request.body || {}
      if (body.text || body.rawQuery) {
        rawQuery = body.text || body.rawQuery
      }
    }

    if (!rawQuery) {
      return reply.code(400).send({
        success: false,
        error: 'query_empty',
        message: '未能获取语音转写文本，请确认音频文件有效或传入 text 字段'
      })
    }

    // ── 指令解析 ──
    const parsed = parseVoiceCommand(rawQuery)

    // ── 数据库查询 ──
    let result = queryManual(parsed)

    // 如果常规匹配失败且解析出了发动机代号，尝试发动机代号反查
    if (!result) {
      const engineMatch = rawQuery.match(/[A-Za-z]+\d+[A-Za-z]*/)
      if (engineMatch) {
        result = queryByEngine(engineMatch[0], { part: parsed.part, metric: parsed.metric, year: parsed.year })
      }
    }

    // ── TTS 文案 ──
    const speechText = toSpeechText({ parsed, result })

    return {
      success: true,
      data: {
        rawQuery,
        parsed: {
          brand: parsed.brand,
          model: parsed.model,
          year: parsed.year,
          part: parsed.part,
          metric: parsed.metric,
          confidence: parsed.confidence
        },
        result: result || null,
        speechText
      }
    }
  })

  /**
   * GET /api/manual/catalog
   */
  app.get('/api/manual/catalog', async (_request, reply) => {
    return {
      success: true,
      data: getCatalog()
    }
  })
}
