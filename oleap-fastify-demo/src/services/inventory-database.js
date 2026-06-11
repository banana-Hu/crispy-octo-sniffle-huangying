/**
 * 冷库库存数据库服务 —— 本地 JSON 文件持久化 + 内存 Map 索引
 *
 * 架构（MVP）：
 *   data/frozen-inventory.json ← 磁盘持久化（单文件，含 inventory + history_logs）
 *   Map<product_name, row>      ← 内存主索引（O(1) 查询）
 *   Map<product_id, product>    ← 产品元数据
 *   Map<location_id, location>  ← 库位元数据
 *   Set<record_id>              ← 幂等去重
 *
 * 升级路径（生产）：
 *   - 替换 _persist() 为 MySQL/PostgreSQL UPSERT
 *   - 替换 init() 为连接池初始化
 *   - history_logs 拆为独立时序表
 *
 * 用法：
 *   import { findStock, snapshot, doInbound, doOutbound, recordHistory, getAllRecords } from './inventory-database.js'
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// ── 路径常量 ──
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.resolve(__dirname, '../../data/frozen-inventory.json')
const DB_BACKUP_DIR = path.resolve(__dirname, '../../data/backups')

// ── 内存数据结构 ──
let rawData = null              // 原始 JSON（按需从磁盘重读）
let inventoryMap = null         // Map<product_name, inventoryRow>
let productMap = null           // Map<product_id, productRow>
let locationMap = null          // Map<location_id, locationRow>
let historyLogsArr = null       // 操作历史数组（最新追加到末尾）
let seenRecordIds = null        // Set<record_id> 幂等去重

// ═══════════════════════════════════════════════════════════
// 初始化（延迟加载，首次调用时触发）
// ═══════════════════════════════════════════════════════════

function init() {
  if (inventoryMap) return

  const raw = _readDB()
  rawData = raw

  inventoryMap = new Map()
  productMap = new Map()
  locationMap = new Map()
  seenRecordIds = new Set()

  // ── 产品索引 ──
  for (const p of (raw.products || [])) {
    productMap.set(p.product_id, p)
  }

  // ── 库位索引 ──
  for (const loc of (raw.locations || [])) {
    locationMap.set(loc.location_id, loc)
  }

  // ── 库存索引（合并产品/库位扩展字段）──
  for (const item of (raw.inventory || [])) {
    const prod = productMap.get(item.product_id) || {}
    const loc = locationMap.get(item.location_id) || {}
    inventoryMap.set(item.product_name, {
      ...item,
      _category: prod.category || '',
      _unit: prod.unit || '箱',
      _unit_weight_kg: prod.unit_weight_kg ?? null,
      _zone: loc.zone || '',
      _location_type: loc.type || ''
    })
  }

  // ── 补充产品目录中有但 inventory 缺失的（库存 = 0）──
  for (const p of (raw.products || [])) {
    if (!inventoryMap.has(p.product_name)) {
      inventoryMap.set(p.product_name, {
        product_id: p.product_id,
        product_name: p.product_name,
        current_stock: 0,
        location_id: '',
        updated_at: '',
        _category: p.category,
        _unit: p.unit || '箱',
        _unit_weight_kg: p.unit_weight_kg ?? null,
        _zone: '',
        _location_type: ''
      })
    }
  }

  // ── 历史记录 + 幂等索引 ──
  historyLogsArr = raw.history_logs || []
  for (const log of historyLogsArr) {
    if (log.record_id) seenRecordIds.add(log.record_id)
  }
}

// ═══════════════════════════════════════════════════════════
// 库存查询
// ═══════════════════════════════════════════════════════════

/**
 * 按货品名查库存行
 *
 * 匹配策略：精确 → 模糊（"鸡腿" 可匹配 "冷冻鸡腿"）
 *
 * @param {string} productName — 货品名（标准名或简称）
 * @returns {object|null}      — 库存行（含 _category/_unit/_zone 等扩展字段）
 */
export function findStock(productName) {
  init()
  if (inventoryMap.has(productName)) return inventoryMap.get(productName)
  for (const [name, row] of inventoryMap) {
    if (name.includes(productName) || productName.includes(name)) return row
  }
  return null
}

/**
 * 全量库存快照（供 LLM 校验上下文 + 报告生成）
 * @returns {Array<{ product_id, product_name, current_stock, location_id, _zone, _unit, ... }>}
 */
export function snapshot() {
  init()
  return [...inventoryMap.values()]
}

/** 产品目录 */
export function getProducts() {
  init()
  return rawData.products || []
}

/** 库位列表 */
export function getLocations() {
  init()
  return [...locationMap.values()]
}

// ═══════════════════════════════════════════════════════════
// 库存写入
// ═══════════════════════════════════════════════════════════

/**
 * 入库操作
 *
 * 自动增加 current_stock，可选更新库位。
 *
 * @param {string} productName — 货品标准名
 * @param {number} quantity    — 入库数量
 * @param {string} [location]  — 目标库位（可选）
 * @param {string} [operator]  — 操作人
 * @returns {{ success:boolean, before?:number, after?:number, item?:object, error?:string }}
 */
export function doInbound(productName, quantity, location, operator) {
  init()
  const row = findStock(productName)
  if (!row) return { success: false, error: 'product_not_found', message: `未找到货品：${productName}` }

  const before = row.current_stock
  row.current_stock += quantity
  if (location) row.location_id = location
  row.updated_at = new Date().toISOString()
  row.updated_by = operator || '未知'

  _persist()
  return { success: true, before, after: row.current_stock, item: row }
}

/**
 * 出库操作
 *
 * 自动扣减 current_stock，超量则拒绝。
 *
 * @param {string} productName — 货品标准名
 * @param {number} quantity    — 出库数量
 * @param {string} [operator]  — 操作人
 * @returns {{ success:boolean, before?:number, after?:number, item?:object, error?:string }}
 */
export function doOutbound(productName, quantity, operator) {
  init()
  const row = findStock(productName)
  if (!row) return { success: false, error: 'product_not_found', message: `未找到货品：${productName}` }

  if (quantity > row.current_stock) {
    return { success: false, error: 'oversold', before: row.current_stock, requested: quantity,
      message: `出库超量：库存仅${row.current_stock}箱，请求${quantity}箱` }
  }

  const before = row.current_stock
  row.current_stock -= quantity
  row.updated_at = new Date().toISOString()
  row.updated_by = operator || '未知'

  _persist()
  return { success: true, before, after: row.current_stock, item: row }
}

// ═══════════════════════════════════════════════════════════
// 操作历史 + 幂等
// ═══════════════════════════════════════════════════════════

/**
 * 查询全部历史记录（倒序，最新在前）
 * @returns {Array}
 */
export function getAllRecords() {
  init()
  return [...historyLogsArr].reverse()
}

/**
 * 按货品名查询历史（供 LLM "入库异常检测" 规则使用）
 * @param {string} productName
 * @returns {Array}
 */
export function getHistory(productName) {
  init()
  return historyLogsArr.filter(l => l.product_name === productName)
}

/**
 * 按时间范围和操作人筛选历史
 *
 * @param {{ startTime?:string, endTime?:string, operator?:string }} [filter]
 * @returns {Array}
 */
export function queryHistory(filter = {}) {
  init()
  let logs = [...historyLogsArr]
  if (filter.startTime) logs = logs.filter(l => l.timestamp >= filter.startTime)
  if (filter.endTime)   logs = logs.filter(l => l.timestamp <= filter.endTime)
  if (filter.operator)  logs = logs.filter(l => l.operator === filter.operator)
  return logs
}

/**
 * 写入一条操作记录（幂等防重）
 *
 * @param {{
 *   record_id: string,        // 唯一标识（由调用方生成）
 *   operation: string,        // 入库/出库/盘点/查询
 *   product_name: string,
 *   quantity: number,
 *   location?: string,
 *   operator?: string,
 *   raw_text?: string,        // 原始语音转写
 *   parsed?: object,          // LLM 提取结果
 *   check?: object,           // LLM 校验结果
 *   tts_text?: string,        // TTS 播报文案
 *   confirmed?: boolean       // 是否已人工确认
 * }} log
 * @returns {{ recorded:boolean, duplicate:boolean, record_id:string }}
 */
export function recordHistory(log) {
  init()

  // ── 幂等：相同 record_id 不重复写入 ──
  if (seenRecordIds.has(log.record_id)) {
    return { recorded: false, duplicate: true, record_id: log.record_id }
  }

  const entry = {
    record_id: log.record_id,
    timestamp: new Date().toISOString(),
    operation: log.operation,
    product_name: log.product_name,
    quantity: log.quantity || 0,
    location: log.location || '',
    operator: log.operator || '未知',
    raw_text: log.raw_text || '',
    parsed_result: log.parsed || log.parsed_result || null,
    check_result: log.check || log.check_result || null,
    tts_text: log.tts_text || '',
    confirmed: log.confirmed !== false
  }

  historyLogsArr.push(entry)
  seenRecordIds.add(log.record_id)

  // 异步落盘（不阻塞主链路）
  setImmediate(() => _persist())

  return { recorded: true, duplicate: false, record_id: log.record_id }
}

/**
 * 批量写入（离线断点续传场景）
 *
 * App 从耳机 Flash 下载多条历史录音后一次性上传。
 * 自动跳过已存在的 record_id。
 *
 * @param {Array} logs — 同 recordHistory 的参数数组
 * @returns {{ accepted:number, skipped:number, total:number }}
 */
export function batchRecordHistory(logs) {
  let accepted = 0, skipped = 0
  for (const log of logs) {
    const r = recordHistory(log)
    r.duplicate ? skipped++ : accepted++
  }
  return { accepted, skipped, total: logs.length }
}

/**
 * 检查 record_id 是否已存在（幂等校验）
 * @param {string} recordId
 * @returns {boolean}
 */
export function exists(recordId) {
  init()
  return seenRecordIds.has(recordId)
}

// ═══════════════════════════════════════════════════════════
// 内部持久化
// ═══════════════════════════════════════════════════════════

/** 读取 JSON 数据库文件 */
function _readDB() {
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf-8')
    return JSON.parse(raw)
  } catch (err) {
    console.error('[inventory-db] 数据库文件读取失败:', DB_PATH, err.message)
    // 返回空库兜底
    return { products: [], locations: [], inventory: [], history_logs: [] }
  }
}

/** 写回 JSON 数据库文件（覆盖写 + 异常保护） */
function _persist() {
  const data = {
    ...rawData,
    inventory: [...inventoryMap.values()].map(item => ({
      product_id: item.product_id,
      product_name: item.product_name,
      current_stock: item.current_stock,
      location_id: item.location_id || '',
      updated_at: item.updated_at || ''
    })),
    history_logs: historyLogsArr
  }

  try {
    // 原子写：先写临时文件 → rename 覆盖（防写一半崩溃）
    const tmpPath = DB_PATH + '.tmp'
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8')
    fs.renameSync(tmpPath, DB_PATH)
  } catch (err) {
    console.error('[inventory-db] 持久化失败:', err.message)
  }
}

/**
 * 创建数据库备份
 * @returns {string} 备份文件路径
 */
export function backup() {
  init()
  fs.mkdirSync(DB_BACKUP_DIR, { recursive: true })
  const ts = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = path.join(DB_BACKUP_DIR, `frozen-inventory-${ts}.json`)
  fs.copyFileSync(DB_PATH, backupPath)
  return backupPath
}
