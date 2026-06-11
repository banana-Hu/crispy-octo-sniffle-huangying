/**
 * LLM 推理服务 —— Claude API 封装 + 内置规则引擎（MVP 降级）
 *
 * 接入流程（生产）：
 *   1. https://console.anthropic.com → API Keys → 生成密钥
 *   2. .env 填入 ANTHROPIC_API_KEY=sk-ant-...
 *   3. 可选：CLAUDE_MODEL=claude-sonnet-4-6（高准确率）或 haiku（低延迟）
 *
 * 降级策略：
 *   无 ANTHROPIC_API_KEY → 自动走内置规则引擎（零外部依赖，3 道业务规则）
 *   Claude 调用超时/网络异常 → 捕获后降级，不中断主链路
 *
 * 依赖 Prompt（生产环境使用）：
 *   src/prompt/extractor.txt  — 冷库单据结构化提取
 *   src/prompt/checker.txt    — 库存智能纠错
 *   src/prompt/reporter.txt   — 盘点报告生成
 *
 * 用法：
 *   import { extractOrder, checkOrder, generateReport } from './llm-service.js'
 *   const order = await extractOrder('冷冻鸡腿入库三十箱到A区')
 *   const check = await checkOrder(order, inventory, historyLogs)
 *   const markdown = await generateReport(batchData, '张三')
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// ── 常量 ──
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROMPT_DIR = path.resolve(__dirname, '../prompt')

const CLAUDE_API_BASE = process.env.CLAUDE_API_BASE || 'https://api.anthropic.com/v1/messages'
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-4-5-20251001'
const CLAUDE_VERSION = '2023-06-01'
const DEFAULT_MAX_TOKENS = 1024
const REQUEST_TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS) || 8000

// ═══════════════════════════════════════════════════════════
// 工具函数
// ═══════════════════════════════════════════════════════════

/** 读取 src/prompt/ 下的 .txt Prompt 文件 */
function loadPrompt(filename) {
  const filePath = path.join(PROMPT_DIR, filename)
  try {
    return fs.readFileSync(filePath, 'utf-8')
  } catch (err) {
    console.error(`[llm-service] Prompt 文件缺失: ${filename}`, err.message)
    throw new Error(`Prompt 文件 ${filename} 不存在，请检查 src/prompt/ 目录`)
  }
}

/**
 * 调用 Claude Messages API（带超时和错误处理）
 *
 * POST https://api.anthropic.com/v1/messages
 * Headers: x-api-key, anthropic-version, content-type
 * Body: { model, max_tokens, system, messages }
 *
 * @param {string} systemPrompt  — 系统 Prompt（冷库领域约束）
 * @param {string} userMessage   — 用户消息（转写文本 / 库存上下文）
 * @param {number} [maxTokens]   — 最大输出 token 数
 * @returns {Promise<string>}    — Claude 返回的文本内容
 */
async function callClaude(systemPrompt, userMessage, maxTokens = DEFAULT_MAX_TOKENS) {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY 未设置')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const resp = await fetch(CLAUDE_API_BASE, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': CLAUDE_VERSION
      },
      body: JSON.stringify({
        model: CLAUDE_MODEL,
        max_tokens: maxTokens,
        system: systemPrompt,
        messages: [{ role: 'user', content: userMessage }]
      }),
      signal: controller.signal
    })

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '')
      throw new Error(`Claude API HTTP ${resp.status}: ${errBody.slice(0, 200)}`)
    }

    const json = await resp.json()
    return json.content?.[0]?.text || ''
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`Claude API 超时 (${REQUEST_TIMEOUT_MS}ms)`)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 尝试调用 Claude，失败则返回 null（不抛异常，供上游降级）
 */
async function tryClaude(systemPrompt, userMessage, maxTokens) {
  try {
    return await callClaude(systemPrompt, userMessage, maxTokens)
  } catch (err) {
    console.warn('[llm-service] Claude 调用失败，降级到内置规则:', err.message)
    return null
  }
}

// ═══════════════════════════════════════════════════════════
// 内置规则引擎（MVP 降级，零外部依赖）
// ═══════════════════════════════════════════════════════════

// ── 操作类型正则 ──
const OP_PATTERNS = [
  { re: /(入|进|搬[入进]|放[入进]|拉[来进]|收货|上架)/, op: '入库' },
  { re: /(出|拿|取[走]?|发[走货]|拣货|下架)/, op: '出库' },
  { re: /(盘[点存]|[还剩]有|剩|看[看下]|查[查看询]|多少)/, op: '查询' }
]

// ── 货品简称 → 标准名（自动补全"冷冻"前缀）──
const PRODUCT_STD = {
  '鸡腿': '冷冻鸡腿', '冷冻鸡腿': '冷冻鸡腿',
  '猪蹄': '冷冻猪蹄', '冷冻猪蹄': '冷冻猪蹄',
  '鸡胸': '冷冻鸡胸', '冷冻鸡胸': '冷冻鸡胸',
  '牛肉': '冷冻牛肉', '冷冻牛肉': '冷冻牛肉',
  '羊肉': '冷冻羊肉', '冷冻羊肉': '冷冻羊肉',
  '水饺': '速冻水饺', '速冻水饺': '速冻水饺',
  '蔬菜': '冷冻蔬菜', '冷冻蔬菜': '冷冻蔬菜',
  '虾仁': '虾仁', '带鱼': '带鱼', '巴沙鱼': '巴沙鱼',
  '三文鱼': '三文鱼', '鱿鱼': '鱿鱼',
  '疫苗': '疫苗', '胰岛素': '胰岛素', '血浆': '血浆',
  '冰淇淋': '冰淇淋', '汤圆': '汤圆'
}

// ── 库位标准化 ──
const LOC_STD = {
  'A区': 'A区', 'A': 'A区', 'a区': 'A区',
  'B区': 'B区', 'B': 'B区', 'b区': 'B区',
  'C区': 'C区', 'C': 'C区', 'c区': 'C区',
  'D区': 'D区', 'D': 'D区', 'd区': 'D区'
}

// ── 中文数字 → 阿拉伯 ──
const CN_NUM = {
  '一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10,
  '十一':11,'十二':12,'十三':13,'十四':14,'十五':15,'二十':20,'二十一':21,
  '二十二':22,'二十三':23,'二十四':24,'二十五':25,'二十六':26,'二十七':27,
  '二十八':28,'二十九':29,'三十':30,'四十':40,'四十二':42,'五十':50,
  '六十':60,'八十':80,'一百':100,'两百':200,'三百':300,'五百':500
}

/**
 * 内置提取器：语音文本 → 结构化库存单据
 *
 * 规则：
 *   - 操作：正则匹配"入库"/"出库"/"查询"关键词
 *   - 货品：长关键词优先，自动补全"冷冻"前缀（鸡腿→冷冻鸡腿）
 *   - 数量：中文数字优先 → 阿拉伯数字+单位兜底
 *   - 库位：A/B/C/D 区标准化
 *
 * @param {string} text — 语音转写文本
 * @returns {{ operation:string, product:string, quantity:number, unit:string, location:string, confidence:number }}
 */
function builtinExtract(text) {
  let operation = '查询'
  for (const { re, op } of OP_PATTERNS) {
    if (re.test(text)) { operation = op; break }
  }

  let product = ''
  for (const [kw, std] of Object.entries(PRODUCT_STD).sort((a, b) => b[0].length - a[0].length)) {
    if (text.includes(kw)) { product = std; break }
  }

  let quantity = 0
  for (const [cn, n] of Object.entries(CN_NUM).sort((a, b) => b[0].length - a[0].length)) {
    if (text.includes(cn)) { quantity = n; break }
  }
  const am = text.match(/(\d+)\s*[箱件盒袋包吨瓶]/)
  if (am) quantity = parseInt(am[1], 10)

  let location = ''
  for (const [kw, std] of Object.entries(LOC_STD)) {
    if (text.includes(kw)) { location = std; break }
  }
  const rowMatch = text.match(/([一二三1-3])排/)
  const levelMatch = text.match(/([一二三1-3])层/)
  if (rowMatch) location += location ? `${rowMatch[1]}排` : `${rowMatch[1]}排`
  if (levelMatch) location += `${levelMatch[1]}层`

  let conf = 0.70
  if (product) conf += 0.12
  if (quantity > 0) conf += 0.06
  if (location) conf += 0.05
  if (operation !== '查询') conf += 0.03

  return {
    operation, product, quantity,
    unit: text.includes('盒') ? '盒' : text.includes('件') ? '件' : '箱',
    location, confidence: Math.min(conf, 0.98)
  }
}

/**
 * 内置校验器：三道业务规则 × 库存快照 × 历史记录
 *
 * 规则优先级：
 *   1. 出库超量 — quantity > current_stock → valid=false
 *   2. 入库异常 — quantity > 历史单次均值 × 3 → needs_confirmation
 *   3. 库位冲突 — 目标库位已存不同品类 → needs_confirmation
 *
 * @param {{ operation, product, quantity, location }} order
 * @param {Array<{ product_name, current_stock, location_id, _zone }>} inventory
 * @param {Array<{ operation, product_name, quantity }>} historyLogs
 * @returns {{ valid:boolean, needs_confirmation:boolean, warnings:string[], tts_text:string }}
 */
function builtinCheck(order, inventory, historyLogs) {
  const warnings = []
  const item = inventory.find(i => i.product_name === order.product)
  let valid = true
  let needsConfirmation = false

  // 规则1：出库超量检测
  if (!item && order.operation === '出库') {
    warnings.push(`出库超量：${order.product}不在库存中`)
    valid = false; needsConfirmation = true
  } else if (item && order.operation === '出库' && order.quantity > item.current_stock) {
    warnings.push(`出库超量：请求${order.quantity}箱 > 库存仅${item.current_stock}箱`)
    valid = false; needsConfirmation = true
  } else if (item && order.operation === '出库' && order.quantity > item.current_stock * 0.8) {
    warnings.push(`出库后库存偏低：剩余${item.current_stock - order.quantity}箱`)
    needsConfirmation = true
  }

  // 规则2：入库数量异常（远超30天历史单次均值）
  if (order.operation === '入库' && order.quantity > 0) {
    const inbounds = (historyLogs || [])
      .filter(l => l.operation === '入库' && l.product_name === order.product)
    if (inbounds.length >= 3) {
      const avg = inbounds.reduce((s, l) => s + (l.quantity || 0), 0) / inbounds.length
      if (order.quantity > avg * 3) {
        warnings.push(`入库异常：本次${order.quantity}箱，远超历史单次均值${Math.round(avg)}箱，请确认`)
        needsConfirmation = true
      }
    }
  }

  // 规则3：库位货品冲突
  if (order.location && (order.operation === '入库' || order.operation === '移库')) {
    const existing = inventory.find(i =>
      i.location_id && order.location.includes(i.location_id?.replace(/\d/g, ''))
      && i.product_name !== order.product
      && i.current_stock > 0
    )
    if (existing) {
      warnings.push(`库位冲突：${order.location}已存放${existing.product_name}，确认混放？`)
      needsConfirmation = true
    }
  }

  // TTS 播报文案
  let ttsText = ''
  const unit = order.unit || '箱'
  const locPart = order.location ? `到${order.location}` : ''

  if (!valid) {
    ttsText = `操作失败：${warnings[0]}`
  } else if (needsConfirmation) {
    ttsText = `请确认：${order.product} ${order.operation} ${order.quantity}${unit}${locPart}，回复确认或取消`
  } else {
    ttsText = `已记录，${order.product}${order.operation}${order.quantity}${unit}${locPart}`
  }

  return { valid, needs_confirmation: needsConfirmation, warnings, tts_text: ttsText }
}

/**
 * 内置报告生成器：盘点数据 → Markdown 报告
 */
function builtinReport(data, operator) {
  const lines = [
    '# 冷库盘点报告',
    '',
    `> 📅 盘点时间：${new Date().toISOString().slice(0, 10)}`,
    `> 👷 操作人：${operator || '系统'}`,
    '',
    '## 一、盘点汇总',
    '| 指标 | 数值 |',
    '|------|------|',
    `| 盘点货品数 | ${data.length} |`
  ]

  let inCount = 0, outCount = 0, diffCount = 0
  for (const d of data) {
    if (d.operation === '入库') inCount++
    else if (d.operation === '出库') outCount++
    const sys = d.systemStock ?? 0
    const act = d.actualStock ?? d.quantity ?? 0
    if (sys !== act) diffCount++
  }
  lines.push(`| 入库记录数 | ${inCount} |`, `| 出库记录数 | ${outCount} |`, `| 库存差异项 | ${diffCount} |`)

  lines.push('', '## 二、库存明细')
  lines.push('| 货品 | 系统库存 | 实盘数量 | 差异 | 库位 | 状态 |')
  lines.push('|------|---------|---------|------|------|------|')

  for (const d of data) {
    const sys = d.systemStock ?? 0, act = d.actualStock ?? d.quantity ?? 0
    const diff = sys - act
    const status = Math.abs(diff) > Math.max(sys * 0.1, 1) ? '🔴 异常' : '✅ 正常'
    lines.push(`| ${d.product_name || d.product} | ${sys}箱 | ${act}箱 | ${diff >= 0 ? '+' : ''}${diff} | ${d.location || '-'} | ${status} |`)
  }

  if (diffCount > 0) {
    lines.push('', '## 三、异常明细', '> 以下货品存在系统库存与实盘数量差异，建议人工复核。')
    for (const d of data) {
      const sys = d.systemStock ?? 0, act = d.actualStock ?? d.quantity ?? 0
      const diff = sys - act
      if (Math.abs(diff) > Math.max(sys * 0.1, 1)) {
        lines.push(`- 🔴 **${d.product_name || d.product}**：系统 ${sys}箱 → 实盘 ${act}箱，差异 ${diff}箱 @ ${d.location || '未知库位'}`)
      }
    }
  }

  lines.push('', '## 四、建议',
    '- 建议定期全盘，减少账实差异',
    '- 高频货品建议设置安全库存预警（库存 < 周均出库量 × 2）',
    '- 冷库温控记录建议与盘点同步核查',
    '', '> 🤖 本报告由「冻语」冷库语音助手自动生成')

  return lines.join('\n')
}

// ═══════════════════════════════════════════════════════════
// 公开接口
// ═══════════════════════════════════════════════════════════

/**
 * 提取结构化库存单据
 *
 * Claude 模式：读取 extractor.txt → POST /v1/messages → 解析 JSON
 * 内置模式：正则 + 字典匹配（操作/货品/数量/库位）
 *
 * @param {string} rawText — ASR 转写文本，如 "冷冻鸡腿入库三十箱到A区"
 * @returns {Promise<{ operation:string, product:string, quantity:number, unit:string, location:string, confidence:number }>}
 */
export async function extractOrder(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return { operation: '查询', product: '', quantity: 0, unit: '箱', location: '', confidence: 0 }
  }

  if (process.env.ANTHROPIC_API_KEY) {
    const sys = loadPrompt('extractor.txt')
    const result = await tryClaude(sys, `转写文本："""${rawText}"""`, 512)
    if (result) {
      try { return JSON.parse(result) } catch { /* 解析失败降级 */ }
    }
  }

  return builtinExtract(rawText)
}

/**
 * 校验库存操作单据
 *
 * Claude 模式：读取 checker.txt → 传入库存快照 + 历史 → 返回校验 JSON
 * 内置模式：三道规则引擎（出库超量 / 入库异常 / 库位冲突）
 *
 * @param {{ operation, product, quantity, location, unit }} order  — 结构化单据
 * @param {Array<{ product_name, current_stock, location_id, _zone, _unit }>} inventory — 当前库存快照
 * @param {Array<{ operation, product_name, quantity }>} historyLogs         — 该货品近30天历史
 * @returns {Promise<{ valid:boolean, needs_confirmation:boolean, warnings:string[], tts_text:string }>}
 */
export async function checkOrder(order, inventory, historyLogs) {
  if (!order || !order.product) {
    return { valid: false, needs_confirmation: true, warnings: ['单据缺少货品名称'], tts_text: '操作失败：单据不完整' }
  }

  if (process.env.ANTHROPIC_API_KEY) {
    const sys = loadPrompt('checker.txt')
    const ctx = [
      '## 当前库存',
      JSON.stringify(inventory),
      '## 待校验单据',
      JSON.stringify(order),
      '## 近30天历史操作',
      JSON.stringify((historyLogs || []).slice(-50))
    ].join('\n\n')
    const result = await tryClaude(sys, ctx, 512)
    if (result) {
      try { return JSON.parse(result) } catch { /* 解析失败降级 */ }
    }
  }

  return builtinCheck(order, inventory, historyLogs)
}

/**
 * 生成盘点报告
 *
 * Claude 模式：读取 reporter.txt → 传入盘点数据 → 返回 Markdown
 * 内置模式：模板拼接（汇总表 + 明细表 + 异常高亮 + 建议）
 *
 * @param {Array<{ product, product_name, operation, systemStock, actualStock, quantity, location }>} data — 盘点数据
 * @param {string} [operator] — 操作人
 * @returns {Promise<string>} — Markdown 格式盘点报告
 */
export async function generateReport(data, operator) {
  if (!Array.isArray(data) || data.length === 0) {
    return '# 盘点报告\n\n> 无盘点数据'
  }

  if (process.env.ANTHROPIC_API_KEY) {
    const sys = loadPrompt('reporter.txt')
    const ctx = `## 盘点数据\n${JSON.stringify(data)}\n\n操作人：${operator || '未知'}`
    const result = await tryClaude(sys, ctx, 2048)
    if (result) return result
  }

  return builtinReport(data, operator)
}
