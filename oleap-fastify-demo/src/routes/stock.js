/**
 * 冷库库存智能校验路由
 * 前缀: /api/stock
 *
 * POST /check  — AI 校验结构化库存单据，返回校验结果 + 耳机 TTS 播报文案
 *
 * 合入
 *   - src/services/llm-service.js   (Claude API + 内置规则引擎)
 *   - src/services/inventory-database.js (库存快照 + 历史记录)
 *   - src/prompt/checker.txt         (库存智能纠错 Prompt)
 */

import { randomUUID } from 'node:crypto'
import { checkOrder } from '../services/llm-service.js'
import {
  snapshot, getHistory,         // 库存快照 + 历史记录（供 LLM 上下文）
  doInbound, doOutbound,        // 自动执行库存变更
  recordHistory                 // 操作历史持久化（幂等）
} from '../services/inventory-database.js'

// ═══════════════════════════════════════════════════════════
// TTS 话术生成（校验结果 → 耳机播报文案）
// ═══════════════════════════════════════════════════════════

function buildTTSText(order, checkResult) {
  const { operation, product, quantity, unit = '箱', location } = order

  // 校验失败 → 错误提示
  if (checkResult.needs_confirmation && !checkResult.valid) {
    return `操作失败：${(checkResult.warnings || [])[0] || '未知错误'}`
  }

  // 需人工确认 → 确认问句
  if (checkResult.needs_confirmation) {
    const locPart = location ? `到${location}` : ''
    return `请确认：${product} ${operation} ${quantity}${unit}${locPart}，回复确认或取消`
  }

  // 校验通过 → 成功确认语
  switch (operation) {
    case '入库':
      return `已记录，${product}入库${quantity}${unit}${location ? '到' + location : ''}`
    case '出库':
      return `已记录，${product}出库${quantity}${unit}，库存已更新`
    case '查询':
    case '盘点':
      return `${product}当前库存${quantity}${unit}${location ? '，位于' + location : ''}`
    default:
      return `操作已记录：${product} ${operation} ${quantity}${unit}`
  }
}

// ═══════════════════════════════════════════════════════════
// 路由注册
// ═══════════════════════════════════════════════════════════

export async function stockRoutes(app) {
  /**
   * POST /check
   *
   * 入参（JSON body）:
   *   order.operation  — 入库 | 出库 | 盘点 | 查询
   *   order.product    — 货品标准名（由上游 extractOrder 补全后传入）
   *   order.quantity   — 数量
   *   order.location   — 目标库位（可选）
   *   operator         — 操作人（可选）
   *
   * 返回:
   *   success, data.recordId, data.validation { valid, needsConfirmation, warnings }
   *   data.ttsText — 耳机播报文案
   *   data.execution — 自动执行结果（仅 valid=true 且无需确认时）
   */
  app.post('/check', async (request, reply) => {
    const body = request.body || {}
    const order = body.order || body

    // ── 入参校验 ──
    if (!order || !order.product || !order.operation) {
      return reply.code(400).send({
        success: false,
        error: 'invalid_order',
        message: '请提供完整结构化单据：operation, product, quantity'
      })
    }

    // ── 库存快照（供 LLM 校验上下文）──
    const inventory = snapshot().map(row => ({
      product_name: row.product_name,
      current_stock: row.current_stock,
      location_id: row.location_id,
      _zone: row._zone,
      _unit: row._unit
    }))

    // ── 该货品近 30 天历史（供"入库异常检测"规则）──
    const historyLogs = getHistory(order.product)

    // ── 调用 LLM 校验（API key 存在走 Claude，否则走内置规则引擎）──
    const checkResult = await checkOrder(order, inventory, historyLogs)

    // ── 自动执行库存变更（仅校验通过且无需人工确认时）──
    let execResult = null
    if (checkResult.valid && !checkResult.needs_confirmation) {
      if (order.operation === '入库') {
        execResult = doInbound(order.product, order.quantity, order.location, body.operator)
      } else if (order.operation === '出库') {
        execResult = doOutbound(order.product, order.quantity, body.operator)
      }
    }

    // ── 生成 TTS 话术（LLM 产出优先，否则内置规则生成）──
    const ttsText = checkResult.tts_text || buildTTSText(order, checkResult)

    // ── 记录操作历史（幂等：repeat record_id 自动跳过）──
    const recordId = `R${Date.now()}-${randomUUID().slice(0, 8)}`
    recordHistory({
      record_id: recordId,
      operation: order.operation,
      product_name: order.product,
      quantity: order.quantity,
      location: order.location || '',
      operator: body.operator || '未知',
      raw_text: body.rawText || '',
      parsed: order,
      check: checkResult,
      tts_text: ttsText,
      confirmed: !checkResult.needs_confirmation
    })

    // ── 返回 uni-app 标准 JSON ──
    return reply.send({
      success: true,
      data: {
        recordId,
        order: {
          operation: order.operation,
          product: order.product,
          quantity: order.quantity,
          unit: order.unit || '箱',
          location: order.location || ''
        },
        validation: {
          valid: checkResult.valid,
          needsConfirmation: checkResult.needs_confirmation,
          warnings: checkResult.warnings || []
        },
        ttsText,
        execution: execResult ? {
          ok: execResult.success,
          before: execResult.before,
          after: execResult.after
        } : null
      }
    })
  })
}
