/**
 * 操作记录路由 — GET /api/records
 *
 * 返回冷库语音操作的完整历史记录（取自 frozen-inventory.json history_logs）。
 */

import { getAllRecords } from '../services/record-service.js'

export async function recordRoutes(app) {
  app.get('/api/records', async (_request, reply) => {
    const records = getAllRecords()
    return reply.send({
      success: true,
      data: {
        total: records.length,
        records
      }
    })
  })
}
