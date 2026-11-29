/** Host half: 首次引导的凭据状态查询，避免前端在 Remote 未就绪时误判。 */
export const name = 'awbotdsh-welcome'
export const inject = ['webServer', 'credentials']

const REFS = ['AIPDD_API_KEY', 'DEEPSEEK_API_KEY', 'AWBOTDSH_PLATFORM_KEY']

export async function apply(ctx: any): Promise<void> {
  const configured = async (): Promise<boolean> => {
    for (const ref of REFS) {
      try {
        const info = await ctx.credentials.describe(ref)
        if (info?.configured === true) return true
      } catch {
        /* 该引用不可读时继续检查其它提供商 */
      }
    }
    return false
  }
  ctx.inject(['webServer'], (child: any) => child.effect(() => child.webServer.register({
    kind: 'exact',
    path: '/api/awbotdsh/welcome',
    handler: async (_req: any, res: any) => {
      let keyConfigured = false
      try {
        keyConfigured = await configured()
      } catch {
        /* 查询失败按未配置返回，前端会继续重试 */
      }
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify({ ok: true, keyConfigured }))
    },
  })))
}
