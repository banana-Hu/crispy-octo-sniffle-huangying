export async function healthRoutes(app) {
  app.get('/health', async () => {
    return {
      success: true,
      service: 'freeze-voice-warehouse',
      version: '0.1.0',
      time: new Date().toISOString(),
      asr: process.env.ALIYUN_ASR_APP_KEY ? 'aliyun' : 'mock',
      llm: process.env.ANTHROPIC_API_KEY ? 'claude' : 'builtin-rules'
    }
  })
}
