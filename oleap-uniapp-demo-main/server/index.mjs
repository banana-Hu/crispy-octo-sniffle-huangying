import express from 'express'
import multer from 'multer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import ffmpegPath from 'ffmpeg-static'

loadLocalEnv()

const app = express()
const port = Number(process.env.WAREHOUSE_API_PORT || 3000)
const dataDir = path.resolve(process.env.WAREHOUSE_DATA_DIR || 'server/data')
const audioDir = path.resolve(process.env.WAREHOUSE_AUDIO_DIR || path.join(dataDir, 'audio'))
const upload = multer({ dest: path.join(os.tmpdir(), 'oleap-warehouse-audio') })
const db = openDatabase()
const oauthTokenCaches = new Map()

app.use(express.json({ limit: '1mb' }))

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'oleap-warehouse-api',
    database: dbPath(),
    asr: hasAsrConfig(),
    llm: hasLlmConfig()
  })
})

app.get('/api/warehouse/hot-words', (_req, res) => {
  res.json({
    ok: true,
    data: [
      { word: '冷冻鸡腿', category: '货品', weight: 100 },
      { word: '胰岛素', category: '药品', weight: 95 },
      { word: 'A区3排', category: '库位', weight: 90 },
      { word: '入库', category: '操作', weight: 80 },
      { word: '出库', category: '操作', weight: 80 },
      { word: '盘点', category: '操作', weight: 75 }
    ]
  })
})

app.get('/api/warehouse/records', (req, res) => {
  const limit = Math.min(Number(req.query.limit || 20), 100)
  const records = db.prepare(`
    SELECT id, session_id AS sessionId, source, status, raw_text AS rawText,
           operation, product, quantity, location, sku, audio_path AS audioPath,
           error_message AS errorMessage, created_at AS createdAt
    FROM warehouse_voice_records
    ORDER BY id DESC
    LIMIT ?
  `).all(limit)
  res.json({ ok: true, data: records })
})

app.post('/api/warehouse/parse-text', async (req, res) => {
  const text = `${req.body?.text || ''}`.trim()
  if (!text) {
    res.status(400).json({ ok: false, message: '缺少 text' })
    return
  }

  try {
    const data = await parseWarehouseText(text)
    const record = saveRecord({
      sessionId: req.body?.sessionId || makeSessionId(),
      source: 'text',
      status: 'success',
      rawText: text,
      result: data
    })
    res.json({ ok: true, data: { ...data, recordId: record.id } })
  } catch (error) {
    const record = saveRecord({
      sessionId: req.body?.sessionId || makeSessionId(),
      source: 'text',
      status: 'error',
      rawText: text,
      errorMessage: error.message || '大模型解析失败'
    })
    res.status(502).json({ ok: false, recordId: record.id, message: error.message || '大模型解析失败' })
  }
})

app.post('/api/voice-process', upload.single('audio'), async (req, res) => {
  const sessionId = `${req.body?.sessionId || makeSessionId()}`
  const providedTranscript = `${req.body?.text || req.body?.transcript || ''}`.trim()
  const source = req.file ? 'audio' : 'text'
  const audioMeta = req.file ? persistUpload(req.file, sessionId) : {}

  try {
    const transcript = providedTranscript || await transcribeAudioFile(audioMeta.path)
    if (!transcript) {
      throw new Error('ASR 未返回识别文本，请确认录音内容清晰且格式为 WAV/PCM/AMR/M4A。')
    }

    const data = await parseWarehouseText(transcript)
    const record = saveRecord({
      sessionId,
      source,
      status: 'success',
      rawText: transcript,
      result: data,
      audioPath: audioMeta.path,
      audioSize: audioMeta.size,
      audioFormat: audioMeta.format
    })

    res.json({
      ok: true,
      data: {
        ...data,
        rawText: transcript,
        recordId: record.id,
        audioPath: audioMeta.path || ''
      }
    })
  } catch (error) {
    const record = saveRecord({
      sessionId,
      source,
      status: 'error',
      rawText: providedTranscript,
      audioPath: audioMeta.path,
      audioSize: audioMeta.size,
      audioFormat: audioMeta.format,
      errorMessage: error.message || '语音处理失败'
    })
    res.status(502).json({ ok: false, recordId: record.id, message: error.message || '语音处理失败' })
  } finally {
    cleanupUpload(req.file)
  }
})

app.post('/api/warehouse/tts', (req, res) => {
  res.json({ ok: true, audioUrl: '', text: req.body?.text || '' })
})

app.post('/api/warehouse/confirm', (req, res) => {
  const sessionId = `${req.body?.sessionId || ''}`
  const operation = `${req.body?.operation || ''}`
  if (sessionId) {
    db.prepare(`
      UPDATE warehouse_voice_records
      SET confirmed = 1, updated_at = ?
      WHERE session_id = ?
    `).run(now(), sessionId)
  }
  res.json({ ok: true, data: { sessionId, operation, confirmed: true } })
})

app.listen(port, '0.0.0.0', () => {
  console.log(`[warehouse-api] listening on http://0.0.0.0:${port}`)
  console.log(`[warehouse-api] database ${dbPath()}`)
})

function openDatabase() {
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(audioDir, { recursive: true })
  const database = new DatabaseSync(dbPath())
  database.exec(`
    CREATE TABLE IF NOT EXISTS warehouse_voice_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      audio_path TEXT,
      audio_format TEXT,
      audio_size INTEGER,
      raw_text TEXT,
      operation TEXT,
      product TEXT,
      quantity TEXT,
      location TEXT,
      sku TEXT,
      needs_confirmation INTEGER DEFAULT 0,
      confirmation_reason TEXT,
      speech_text TEXT,
      result_json TEXT,
      error_message TEXT,
      confirmed INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_warehouse_voice_records_created_at
      ON warehouse_voice_records(created_at);
    CREATE INDEX IF NOT EXISTS idx_warehouse_voice_records_session_id
      ON warehouse_voice_records(session_id);

    CREATE TABLE IF NOT EXISTS warehouse_parse_test_cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_no INTEGER NOT NULL UNIQUE,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      transcript TEXT NOT NULL,
      expected_output TEXT NOT NULL,
      source_file TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_warehouse_parse_test_cases_category
      ON warehouse_parse_test_cases(category);
  `)
  return database
}

function dbPath() {
  return path.join(dataDir, 'warehouse.sqlite')
}

function saveRecord(input) {
  const result = input.result || {}
  const timestamp = now()
  const statement = db.prepare(`
    INSERT INTO warehouse_voice_records (
      session_id, source, status, audio_path, audio_format, audio_size,
      raw_text, operation, product, quantity, location, sku,
      needs_confirmation, confirmation_reason, speech_text, result_json,
      error_message, confirmed, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const info = statement.run(
    input.sessionId || makeSessionId(),
    input.source || 'audio',
    input.status || 'success',
    input.audioPath || null,
    input.audioFormat || null,
    input.audioSize || null,
    input.rawText || result.rawText || null,
    result.operation || null,
    result.product || null,
    result.quantity || null,
    result.location || null,
    result.sku || null,
    result.needsConfirmation ? 1 : 0,
    result.confirmationReason || null,
    result.speechText || null,
    input.result ? JSON.stringify(result) : null,
    input.errorMessage || null,
    0,
    timestamp,
    timestamp
  )
  return { id: Number(info.lastInsertRowid) }
}

function persistUpload(file, sessionId) {
  const original = file.originalname || ''
  const extension = path.extname(original) || '.wav'
  const safeName = `${sessionId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${extension}`
  const target = path.join(audioDir, safeName)
  fs.copyFileSync(file.path, target)
  return {
    path: target,
    size: file.size || fs.statSync(target).size,
    format: inferAudioFormat(original || target)
  }
}

async function transcribeAudioFile(filePath) {
  if (!filePath) {
    throw new Error('缺少录音文件')
  }
  if (shouldUseQianfanAsr()) {
    const asrFilePath = await ensurePcmForQianfanAsr(filePath)
    return transcribeWithQianfan(asrFilePath)
  }
  if (!hasAsrConfig()) {
    throw new Error('缺少百度语音 ASR 配置，请在 .env.local 配置 BAIDU_SPEECH_API_KEY 和 BAIDU_SPEECH_SECRET_KEY。')
  }

  const audio = fs.readFileSync(filePath)
  const token = await getBaiduAccessToken()
  const body = {
    format: inferAudioFormat(filePath),
    rate: Number(process.env.BAIDU_SPEECH_RATE || 16000),
    channel: Number(process.env.BAIDU_SPEECH_CHANNEL || 1),
    cuid: process.env.BAIDU_SPEECH_CUID || 'oleap-warehouse',
    token,
    dev_pid: Number(process.env.BAIDU_SPEECH_DEV_PID || 1537),
    len: audio.length,
    speech: audio.toString('base64')
  }

  const response = await fetch('https://vop.baidu.com/server_api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.err_no !== 0) {
    throw new Error(data.err_msg || data.error_description || `百度 ASR 失败 HTTP ${response.status}`)
  }
  return Array.isArray(data.result) ? data.result.join('').trim() : ''
}

async function ensurePcmForQianfanAsr(filePath) {
  if (!ffmpegPath) {
    throw new Error('后端缺少 ffmpeg，无法将录音转为千帆短语音识别要求的 PCM 格式。')
  }
  const target = filePath.replace(/\.[^.]+$/, '') + '.asr.pcm'
  await convertToPcm(filePath, target)
  return target
}

function convertToPcm(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-i', inputPath,
      '-f', 's16le',
      '-ar', '16000',
      '-ac', '1',
      outputPath
    ]
    const child = spawn(ffmpegPath, args, { windowsHide: true })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    child.on('error', (error) => {
      reject(new Error(`音频转码失败：${error.message}`))
    })
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputPath)) {
        resolve(outputPath)
      } else {
        const detail = stderr.split(/\r?\n/).filter(Boolean).slice(-3).join(' ')
        reject(new Error(`音频转 PCM 失败，请确认录音文件有效。${detail}`))
      }
    })
  })
}

async function transcribeWithQianfan(filePath) {
  const apiKey = process.env.QIANFAN_API_KEY
  const appId = process.env.QIANFAN_APP_ID
  const audio = fs.readFileSync(filePath)
  const form = new FormData()
  form.append('app_id', appId)
  form.append('file', new Blob([audio], { type: 'application/octet-stream' }), path.basename(filePath))
  form.append('agent_code', process.env.QIANFAN_ASR_AGENT_CODE || '')

  const response = await fetch('https://qianfan.baidubce.com/v2/app/instance/vop_asr', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.code !== 'success') {
    throw new Error(data.message || data.error?.message || `千帆短语音识别失败 HTTP ${response.status}`)
  }
  return `${data.result || ''}`.trim()
}

async function getBaiduAccessToken() {
  const apiKey = process.env.BAIDU_SPEECH_API_KEY || process.env.BAIDU_API_KEY
  const secretKey = process.env.BAIDU_SPEECH_SECRET_KEY || process.env.BAIDU_SECRET_KEY
  return getBaiduOAuthToken('speech', apiKey, secretKey)
}

async function getBaiduOAuthToken(cacheKey, apiKey, secretKey) {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const cached = oauthTokenCaches.get(cacheKey)
  if (cached && cached.expiresAt - 60 > nowSeconds) {
    return cached.token
  }

  const params = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: apiKey,
    client_secret: secretKey
  })
  const response = await fetch(`https://aip.baidubce.com/oauth/2.0/token?${params.toString()}`)
  const data = await response.json().catch(() => ({}))
  if (!response.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || '百度 access token 获取失败')
  }
  const tokenInfo = {
    token: data.access_token,
    expiresAt: nowSeconds + Number(data.expires_in || 2592000)
  }
  oauthTokenCaches.set(cacheKey, tokenInfo)
  return tokenInfo.token
}

async function parseWarehouseText(text) {
  const apiKey = process.env.QIANFAN_API_KEY || process.env.BAIDU_QIANFAN_API_KEY || process.env.BAIDU_API_KEY
  if (!apiKey) {
    throw new Error('缺少 QIANFAN_API_KEY，请在 .env.local 配置百度千帆 API Key')
  }

  const model = process.env.QIANFAN_MODEL || 'deepseek-v3.1-250821'
  const secretKey = process.env.QIANFAN_SECRET_KEY || process.env.BAIDU_QIANFAN_SECRET_KEY || ''
  const requestBody = {
    model,
    stream: false,
    temperature: 0.1,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content: [
          '你是冷库仓储语音指令解析器。',
          '只输出 JSON，不要解释。',
          '字段：rawText, operation, product, quantity, location, sku, needsConfirmation, confirmationReason, speechText。',
          'operation 只能是 入库、出库、盘点、移库、报损、unknown。',
          '信息缺失或数量/库位异常时 needsConfirmation=true。'
        ].join('')
      },
      { role: 'user', content: text }
    ]
  }
  const response = secretKey
    ? await callQianfanWithAccessToken(apiKey, secretKey, requestBody)
    : await callQianfanWithBearer(apiKey, requestBody)

  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(body?.error?.message || body?.message || body?.error_msg || `千帆请求失败 HTTP ${response.status}`)
  }

  const content = body?.choices?.[0]?.message?.content || body?.result || '{}'
  let parsed
  try {
    parsed = JSON.parse(content)
  } catch {
    throw new Error('大模型返回不是 JSON')
  }

  return normalizeWarehouseResult({ ...parsed, rawText: parsed.rawText || text })
}

async function callQianfanWithBearer(apiKey, requestBody) {
  return fetch('https://qianfan.baidubce.com/v2/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(requestBody)
  })
}

async function callQianfanWithAccessToken(apiKey, secretKey, requestBody) {
  const accessToken = await getBaiduOAuthToken('qianfan', apiKey, secretKey)
  const url = `https://aip.baidubce.com/rpc/2.0/ai_custom/v1/wenxinworkshop/chat/completions?access_token=${encodeURIComponent(accessToken)}`
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody)
  })
}

function normalizeWarehouseResult(value) {
  const operation = `${value.operation || 'unknown'}`
  const needsConfirmation = Boolean(value.needsConfirmation || operation === 'unknown')
  const product = `${value.product || ''}`
  const quantity = `${value.quantity || ''}`
  const location = `${value.location || ''}`
  const speechText = value.speechText || buildSpeechText({ operation, product, quantity, location, needsConfirmation })
  return {
    rawText: `${value.rawText || ''}`,
    operation,
    product,
    quantity,
    location,
    sku: `${value.sku || ''}`,
    needsConfirmation,
    confirmationReason: `${value.confirmationReason || (needsConfirmation ? '信息不完整' : '')}`,
    speechText
  }
}

function buildSpeechText(result) {
  if (result.needsConfirmation) {
    return `${result.operation || '操作'}记录需要确认`
  }
  return ['已记录', result.product, result.quantity, result.operation, result.location ? `至${result.location}` : '']
    .filter(Boolean)
    .join('')
}

function inferAudioFormat(value) {
  const extension = path.extname(value || '').toLowerCase().replace('.', '')
  if (['wav', 'pcm', 'amr', 'm4a'].includes(extension)) return extension
  return process.env.BAIDU_SPEECH_FORMAT || 'wav'
}

function hasAsrConfig() {
  return shouldUseQianfanAsr() || Boolean(
    (process.env.BAIDU_SPEECH_API_KEY || process.env.BAIDU_API_KEY) &&
    (process.env.BAIDU_SPEECH_SECRET_KEY || process.env.BAIDU_SECRET_KEY)
  )
}

function hasLlmConfig() {
  return Boolean(process.env.QIANFAN_API_KEY || process.env.BAIDU_QIANFAN_API_KEY || process.env.BAIDU_API_KEY)
}

function shouldUseQianfanAsr() {
  return Boolean(process.env.QIANFAN_API_KEY?.startsWith('bce-v3/') && process.env.QIANFAN_APP_ID)
}

function makeSessionId() {
  return `wh_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`
}

function now() {
  return new Date().toISOString()
}

function cleanupUpload(file) {
  if (!file?.path) return
  fs.rm(file.path, { force: true }, () => {})
}

function loadLocalEnv() {
  const envPath = path.resolve('.env.local')
  if (!fs.existsSync(envPath)) return
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const index = trimmed.indexOf('=')
    if (index < 0) continue
    const key = trimmed.slice(0, index).trim()
    const value = trimmed.slice(index + 1).trim()
    if (key && process.env[key] == null) {
      process.env[key] = value
    }
  }
}
