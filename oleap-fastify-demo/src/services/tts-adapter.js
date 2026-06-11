/**
 * TTS 语音播报适配器
 *
 * 输入：结构化查询 + 数据库结果
 * 输出：≤30字自然口语文案，适配 Oleap 耳机语音播报
 */

/**
 * @param {{ parsed:{ brand:string, model:string, year:string, part:string, metric:string }, result:{ value:string, unit:string, spec:string }|null }} input
 * @param {{ maxChars?:number }} [opts]
 * @returns {string}
 */
export function toSpeechText({ parsed, result }, opts = {}) {
  const maxChars = opts.maxChars || 35

  if (!result) {
    return '抱歉，未找到该维修参数，请确认车型和配件后重试'
  }

  const { brand, model, year, part, metric } = parsed
  const yearStr = year ? `${year}款` : ''

  // 数值口语化：25-30 → 25到30、N·m → 牛米
  const spokenValue = result.value.replace(/-/g, '到')
  const spokenUnit = result.unit.replace(/N·m/g, '牛米').replace(/mm/g, '毫米').replace(/km/g, '公里')

  // 组装完整播报
  let speech = `${yearStr}${brand}${model}${part}${metric}为${spokenValue}${spokenUnit}`

  // 工艺备注（截断保证总长不超限）
  if (result.spec) {
    const remaining = maxChars - speech.length
    if (remaining > 6) {
      const note = result.spec.length > remaining ? result.spec.slice(0, remaining - 1) + '…' : result.spec
      speech += `，${note}`
    }
  }

  return speech
}
