/**
 * 维修数据库服务
 *
 * 启动时加载 manual-db.json 到内存，构建多级 Map 索引：
 *   主索引：品牌|车型|配件|指标 → spec 条目
 *   发动机索引：发动机代号 → vehicle 引用
 *
 * 查询策略（按优先级）：
 *   1) 精确匹配 brand|model|part|metric
 *   2) 发动机代号反查车型 → 精确匹配
 *   3) 模糊匹配（仅 part+metric → 按配件名扫描全库）
 *   4) 兜底返回 null
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = path.resolve(__dirname, '../../data/manual-db.json')

// ── 内存数据结构 ──
let rawData = null                              // 原始JSON
let primaryIndex = null                         // Map<"brand|model|part|metric", specEntry>
let engineIndex = null                          // Map<"EA888", vehicle>

// ═══════════════════════════════════════════════════════════
// 初始化
// ═══════════════════════════════════════════════════════════

function init() {
  if (primaryIndex) return

  const raw = fs.readFileSync(DB_PATH, 'utf-8')
  rawData = JSON.parse(raw)

  primaryIndex = new Map()
  engineIndex = new Map()

  for (const v of rawData.vehicles) {
    // 发动机代号索引
    if (v.engineCode) {
      engineIndex.set(v.engineCode.toUpperCase(), v)
    }

    for (const spec of v.specs) {
      const key = `${v.brand}|${v.model}|${spec.part}|${spec.metric}`
      primaryIndex.set(key, { ...spec, _brand: v.brand, _model: v.model, _years: v.years, _source: spec.source })

      // 别名组合键
      for (const va of (v.aliases || [])) {
        for (const pa of (spec.aliases || [])) {
          const aliasKey = `${v.brand}|${va}|${pa}|${spec.metric}`
          if (!primaryIndex.has(aliasKey)) {
            primaryIndex.set(aliasKey, primaryIndex.get(key))
          }
        }
      }
    }
  }
}

// ═══════════════════════════════════════════════════════════
// 查询
// ═══════════════════════════════════════════════════════════

/**
 * @param {{ brand?:string, model?:string, year?:string, part:string, metric:string }} params
 * @returns {{ value:string, unit:string, spec:string, confidence:number, source:string } | null}
 */
export function query({ brand, model, year, part, metric }) {
  if (!primaryIndex) init()

  if (!part) return null

  // ── 策略1：精确键匹配 ──
  if (brand && model) {
    const exactKey = `${brand}|${model}|${part}|${metric}`
    const hit = primaryIndex.get(exactKey)
    if (hit) return formatResult(hit, year)
  }

  // ── 策略2：扫描主键池 → 按配件+指标模糊匹配（首命中即返）──
  for (const [key, spec] of primaryIndex) {
    if (key.endsWith(`|${part}|${metric}`)) {
      // 如果指定了品牌车型但没精确命中，跳过不匹配的条目
      if (brand && spec._brand !== brand) continue
      return formatResult(spec, year)
    }
  }

  // ── 策略3：仅按配件名扫描（忽略指标）──
  for (const [key, spec] of primaryIndex) {
    const keyParts = key.split('|')
    if (keyParts[2] === part) {
      return formatResult(spec, year)
    }
  }

  return null
}

/**
 * 发动机代号查询
 * @param {string} engineCode 如 "EA888"
 * @param {{ part:string, metric:string, year?:string }} params
 */
export function queryByEngine(engineCode, { part, metric, year }) {
  if (!primaryIndex) init()

  const vehicle = engineIndex.get(engineCode.toUpperCase())
  if (!vehicle) return null

  return query({ brand: vehicle.brand, model: vehicle.model, year: year || '', part, metric })
}

// ═══════════════════════════════════════════════════════════
// 目录
// ═══════════════════════════════════════════════════════════

/**
 * @returns {{ vehicles: Array<{ brand, model, generation, engineCode, years, parts }> }}
 */
export function getCatalog() {
  if (!rawData) init()

  return {
    vehicles: rawData.vehicles.map(v => ({
      brand: v.brand,
      model: v.model,
      generation: v.generation,
      engineCode: v.engineCode,
      years: v.years,
      parts: v.specs.map(s => ({ part: s.part, metric: s.metric }))
    }))
  }
}

// ═══════════════════════════════════════════════════════════
// 内部
// ═══════════════════════════════════════════════════════════

function formatResult(specEntry, year) {
  const yearSupported = year && specEntry._years?.includes(year)
  return {
    value: specEntry.value,
    unit: specEntry.unit,
    spec: specEntry.note,
    confidence: yearSupported ? 0.95 : year ? 0.80 : 0.75,
    source: specEntry._source || specEntry.source
  }
}
