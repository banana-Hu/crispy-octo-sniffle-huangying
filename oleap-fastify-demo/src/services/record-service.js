/**
 * 操作记录持久化服务
 *
 * 每次语音操作写入一条记录到 data/frozen-inventory.json 的 history_logs 数组。
 * 支持幂等去重（相同 record_id 不重复写入）。
 */

import { getAllRecords as dbAllRecords, getHistory as dbGetHistory, recordHistory as dbRecordHistory, exists as dbExists } from './inventory-database.js'

/** 全部历史记录（倒序） */
export function getAllRecords() {
  return dbAllRecords()
}

/** 按货品名查历史 */
export function getHistory(productName) {
  return dbGetHistory(productName)
}

/** 写入一条记录（幂等） */
export function addRecord(entry) {
  return dbRecordHistory({
    record_id: entry.record_id,
    operation: entry.operation,
    product_name: entry.product_name,
    quantity: entry.quantity || 0,
    location: entry.location || '',
    operator: entry.operator || '未知',
    raw_text: entry.raw_text || '',
    parsed: entry.parsed || null,
    check: entry.check || null,
    tts_text: entry.tts_text || '',
    confirmed: entry.confirmed !== false
  })
}

/** 幂等检查 */
export function exists(recordId) {
  return dbExists(recordId)
}
