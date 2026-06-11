/**
 * 「冻语」冷库语音仓储后端 —— 核心路由
 *
 * POST /api/transcript/parse  — 音频→ASR→结构化库存单据
 * POST /api/stock/query       — 货品库存查询
 * POST /api/stock/report      — 批量盘点→Markdown 报告
 * GET  /api/frozen/records    — 全量操作历史
 * GET  /api/frozen/catalog    — 货品目录 + 库位 + 热词（供 App 离线缓存）
 *
 * Content-Type 双模式：
 *   multipart/form-data  — 字段名 audio，接收 OPUS/WAV 音频
 *   application/json     — { text: "..." } App 已完成 ASR 直传文本
 */

import { speechToText, getHotwords } from '../services/asr-service.js'
import { extractOrder, generateReport } from '../services/llm-service.js'
import {
  findStock, snapshot, getProducts, getLocations, getAllRecords
} from '../services/inventory-database.js'

// ═══════════════════════════════════════════════════════════
// 路由注册
// ═══════════════════════════════════════════════════════════

export async function frozenRoutes(app) {

  // ─────────────────────────────────────────────────────────
  // POST /api/transcript/parse
  //   音频上传 → ASR 转文字 → Claude 结构化提取
  // ─────────────────────────────────────────────────────────
  app.post('/api/transcript/parse', async (request, reply) => {
    let rawText = ''
    let asrMeta = null

    const ct = request.headers['content-type'] || ''

    if (ct.includes('multipart/form-data')) {
      // ── 模式A：音频文件（OPUS / WAV）──
      let part
      try { part = await request.file() } catch (_) { /* pass */ }
      if (!part) {
        return reply.code(400).send({
          success: false, error: 'audio_missing',
          message: '请使用字段名 audio 上传音频文件（OPUS/WAV）'
        })
      }

      const chunks = []
      for await (const c of part.file) chunks.push(c)
      const audioBuf = Buffer.concat(chunks)

      // ASR（挂载冷库热词表）
      const asr = await speechToText(audioBuf, { hotwordTable: 'frozen-coldchain-v1' })
      rawText = asr.text
      asrMeta = { confidence: asr.confidence, latencyMs: asr.latencyMs }

    } else if (ct.includes('application/json')) {
      // ── 模式B：App 已完成 ASR，直传文本 ──
      const body = request.body || {}
      rawText = body.text || body.rawText || ''
    }

    if (!rawText || rawText.trim().length === 0) {
      return reply.code(400).send({
        success: false, error: 'transcription_empty',
        message: '未能获取语音转写文本，请上传有效音频或传入 text 字段'
      })
    }

    // ── LLM 结构化提取 ──
    const order = await extractOrder(rawText)

    if (!order.product) {
      return reply.code(422).send({
        success: false, error: 'parse_failed',
        message: '未能从语音中识别出货品名称，请重说',
        data: { rawText, order }
      })
    }

    return reply.send({
      success: true,
      data: {
        rawText,
        asr: asrMeta,
        order: {
          operation: order.operation,
          product: order.product,
          quantity: order.quantity,
          unit: order.unit || '箱',
          location: order.location || '',
          confidence: order.confidence
        }
      }
    })
  })

  // ─────────────────────────────────────────────────────────
  // POST /api/stock/query
  //   根据货品名称查全仓库库存（支持模糊：鸡腿 → 冷冻鸡腿）
  // ─────────────────────────────────────────────────────────
  app.post('/api/stock/query', async (request, reply) => {
    const body = request.body || {}
    const productName = body.product || body.product_name || ''

    if (!productName) {
      // 无货品名 → 返回全量库存
      return reply.send({
        success: true,
        data: {
          inventory: snapshot().map(r => ({
            product_name: r.product_name,
            product_id: r.product_id,
            current_stock: r.current_stock,
            location: r.location_id,
            zone: r._zone,
            unit: r._unit,
            updated_at: r.updated_at
          })),
          locations: getLocations(),
          products: getProducts()
        }
      })
    }

    const row = findStock(productName)
    if (!row) {
      return reply.code(404).send({
        success: false, error: 'not_found',
        message: `未找到货品：${productName}`
      })
    }

    // 附最近 10 条历史
    const history = getHistory(row.product_name).slice(-10)

    return reply.send({
      success: true,
      data: {
        product_name: row.product_name,
        product_id: row.product_id,
        current_stock: row.current_stock,
        location: row.location_id,
        zone: row._zone,
        unit: row._unit,
        updated_at: row.updated_at,
        recentHistory: history
      }
    })
  })

  // ─────────────────────────────────────────────────────────
  // POST /api/stock/report
  //   批量盘点数据 → Claude 生成 Markdown 盘点报告
  // ─────────────────────────────────────────────────────────
  app.post('/api/stock/report', async (request, reply) => {
    const body = request.body || {}
    const data = body.data || body.items || []

    if (!Array.isArray(data) || data.length === 0) {
      return reply.code(400).send({
        success: false, error: 'data_empty',
        message: '请提供盘点数据数组 data'
      })
    }

    // 自动注入 systemStock（系统中该货品当前库存）
    const enriched = data.map(d => {
      const stock = findStock(d.product || d.product_name)
      return {
        ...d,
        product_name: d.product || d.product_name,
        systemStock: stock?.current_stock ?? 0,
        location: stock?.location_id || d.location || ''
      }
    })

    const reportText = await generateReport(enriched, body.operator)

    return reply.send({
      success: true,
      data: { report: reportText, enriched }
    })
  })

  // ─────────────────────────────────────────────────────────
  // GET /api/frozen/records
  //   读取全部历史操作记录
  // ─────────────────────────────────────────────────────────
  app.get('/api/frozen/records', async (_request, reply) => {
    return reply.send({
      success: true,
      data: { records: getAllRecords() }
    })
  })

  // ─────────────────────────────────────────────────────────
  // GET /api/frozen/catalog
  //   货品目录 + 库位 + 热词（供 App 离线缓存）
  // ─────────────────────────────────────────────────────────
  app.get('/api/frozen/catalog', async (_request, reply) => {
    return reply.send({
      success: true,
      data: {
        products: getProducts(),
        locations: getLocations(),
        hotwords: getHotwords()
      }
    })
  })
}
