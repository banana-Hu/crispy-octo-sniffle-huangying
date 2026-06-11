/**
 * 语音指令结构化解析器
 *
 * 输入：ASR 转写后的原始文本
 * 输出：{ brand, model, year, part, metric, confidence }
 *
 * 能力：
 * - 品牌/车型精确匹配（大众→迈腾、丰田→凯美瑞……）
 * - 年份简写（22款→2022）
 * - 发动机代号识别（EA888→大众迈腾、M20A→丰田凯美瑞……）
 * - 配件口语别名（机滤→机油滤清器、电瓶→蓄电池……）
 * - 指标关键词匹配（扭矩、拆装规范……）
 * - 置信度评分
 */

// ── 车型字典（品牌→车型→别名+发动机代号）──
const VEHICLE_MAP = [
  {
    brand: '大众', model: '迈腾',
    keywords: ['迈腾', 'Magotan', '迈腾B8', '迈腾B9', '帕萨特'],
    engineCodes: ['EA888', 'EA888 GEN3', 'EA888 GEN3B']
  },
  {
    brand: '丰田', model: '凯美瑞',
    keywords: ['凯美瑞', 'Camry', '凯美瑞双擎', '佳美'],
    engineCodes: ['M20A', 'M20C', 'A25A', 'A25B']
  },
  {
    brand: '本田', model: '雅阁',
    keywords: ['雅阁', 'Accord', '雅阁锐·混动', '雅阁王'],
    engineCodes: ['L15B', 'L15BR', 'L15BN', 'LFB']
  },
  {
    brand: '日产', model: '轩逸',
    keywords: ['轩逸', 'Sylphy', '轩逸经典', '轩逸e-POWER'],
    engineCodes: ['HR16', 'HR16DE']
  },
  {
    brand: '比亚迪', model: '秦PLUS',
    keywords: ['秦PLUS', '秦plus', '秦PLUS DM-i', '秦PLUS EV', '秦'],
    engineCodes: ['BYD472QA', 'BYD472ZQA']
  }
]

// ── 发动机代号 → 车型反查索引（启动时构建）──
const ENGINE_INDEX = new Map()
for (const v of VEHICLE_MAP) {
  for (const code of v.engineCodes) {
    ENGINE_INDEX.set(code.toUpperCase(), { brand: v.brand, model: v.model })
  }
}

// ── 配件别名映射（口语→标准名）──
const PART_ALIASES = {
  '机滤': '机油滤清器', '机油滤': '机油滤清器', '机油格': '机油滤清器',
  '火嘴': '火花塞', '点火塞': '火花塞',
  '电瓶': '蓄电池', '12V电池': '蓄电池', '启动电池': '蓄电池',
  '轮毂螺母': '轮胎螺母', '车轮螺母': '轮胎螺母', '轮胎螺丝': '轮胎螺母'
}

// ── 配件标准名及别名集合（按长度降序，优先匹配长名）──
const ALL_PARTS = ['机油滤清器', '机滤', '机油滤', '机油格',
  '火花塞', '火嘴', '点火塞',
  '蓄电池', '电瓶', '12V电池', '启动电池',
  '轮胎螺母', '轮毂螺母', '车轮螺母', '轮胎螺丝']
  .sort((a, b) => b.length - a.length)

// ── 指标关键词 ──
const METRICS = ['拆装规范', '更换周期', '最小厚度', '扭矩', '间隙']

// ═══════════════════════════════════════════════════════════
// 匹配辅助函数
// ═══════════════════════════════════════════════════════════

/** 在文本中查找车型关键词，返回 { brand, model, matchType } */
function matchVehicle(text) {
  // 1) 先查发动机代号（最高优先级）
  for (const [code, info] of ENGINE_INDEX) {
    if (text.toUpperCase().includes(code)) {
      return { ...info, matchType: 'engineCode' }
    }
  }
  // 2) 查车型关键词
  for (const v of VEHICLE_MAP) {
    for (const kw of v.keywords) {
      if (text.includes(kw)) {
        return { brand: v.brand, model: v.model, matchType: kw === v.model ? 'exact' : 'alias' }
      }
    }
  }
  return null
}

/** 提取年份：22款→2022、2022款→2022、22年→2022 */
function extractYear(text) {
  // 四位年份
  const m4 = text.match(/(\d{4})\s*[款年]/)
  if (m4) return m4[1]
  // 两位年份
  const m2 = text.match(/(\d{2})\s*[款年]/)
  if (m2) return `20${m2[1]}`
  return ''
}

/** 提取配件名，命中别名自动转标准名 */
function extractPart(text) {
  for (const name of ALL_PARTS) {
    if (text.includes(name)) {
      return PART_ALIASES[name] || name
    }
  }
  return ''
}

/** 提取查询指标 */
function extractMetric(text) {
  for (const m of METRICS) {
    if (text.includes(m)) return m
  }
  // 缺省：若含"安装扭矩"→扭矩，否则返回空
  if (text.includes('安装')) return ''
  return '扭矩'
}

/** 计算置信度 0.0~1.0 */
function calcConfidence(vehicle, year, part, metric) {
  if (!part) return 0.0
  let score = 0.45 // 命中配件

  if (vehicle) {
    score += 0.25
    if (vehicle.matchType === 'engineCode') score += 0.10 // 发动机代号最高
    else if (vehicle.matchType === 'exact') score += 0.05
  }
  if (year) score += 0.10
  if (metric) score += 0.10

  return Math.min(score, 0.98)
}

// ═══════════════════════════════════════════════════════════
// 公开接口
// ═══════════════════════════════════════════════════════════

/**
 * @param {string} rawText  ASR 转写文本
 * @returns {{ brand:string, model:string, year:string, part:string, metric:string, confidence:number }}
 */
export function parseVoiceCommand(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return { brand: '', model: '', year: '', part: '', metric: '', confidence: 0 }
  }

  const vehicle = matchVehicle(rawText)
  const year = extractYear(rawText)
  const part = extractPart(rawText)
  const metric = extractMetric(rawText)
  const confidence = calcConfidence(vehicle, year, part, metric)

  return {
    brand: vehicle?.brand || '',
    model: vehicle?.model || '',
    year,
    part,
    metric,
    confidence
  }
}
