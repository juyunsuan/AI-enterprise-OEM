/**
 * 把邮箱引擎接到真实依赖上：本地状态目录、凭据 vault、宿主模型与知识库，以及收信定时器。
 *
 * 库对象通过 {@link MailLibraries} 注入，因此这一段可测；`realLibraries` 只做一次导入，
 * 不做任何决定。
 * @module @aipdd/dsh-awbotdsh-small-world/mail-wiring
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import nodemailer from 'nodemailer'
import { connect } from 'node:tls'
import { MailEngine, type MailChannels, type MailSecrets } from './mail-engine.ts'
import { imapClient, messageParser, pop3Lines, smtpTransport, type MailLibraries, type TcpSocket } from './mail-adapters.ts'
import { createGeneration, type MailLlm } from './mail-generate.ts'
import { MailStore } from './mail-state.ts'
import type { ImapClientLike, ParsedMessage, SmtpTransportLike } from './mail-net.ts'
import type { MailPersona } from './mail-engine.ts'

/** 知识库与分身对本层的读取面。 */
export interface MailKnowledge {
  personas(): Promise<MailPersona[]>
  knowledge(query: string): Promise<string>
}

/** 装配需要的环境。 */
export interface MailWiring {
  store: MailStore
  engine: MailEngine
  libs: MailLibraries
  secrets: MailSecrets
}

/** 真实库的注入实现。 */
export function realLibraries(): MailLibraries {
  return {
    imap: (options): ImapClientLike => new ImapFlow(options) as unknown as ImapClientLike,
    smtp: (options): SmtpTransportLike => nodemailer.createTransport(options as never),
    parse: async (raw): Promise<ParsedMessage> => simpleParser(new TextDecoder().decode(raw)),
    socket: (options): TcpSocket => connect(options),
  }
}

/** 口令读写：落在插件既有的 DPAPI vault 里。 */
export function vaultSecrets(vault: {
  dataDir: string
  get(name: string): Promise<string | null>
  set(name: string, value: string): Promise<void>
}): MailSecrets & { exists(name: string): boolean } {
  return {
    get: name => vault.get(name),
    set: (name, value) => vault.set(name, value),
    exists: name => existsSync(join(vault.dataDir, 'keys', `${name}.dpapi`)),
  }
}

/** 建出邮箱引擎：状态在插件数据目录，口令在 vault，模型与知识走宿主服务。 */
export function createMailWiring(options: {
  dataDir: string
  vault: { dataDir: string; get(name: string): Promise<string | null>; set(name: string, value: string): Promise<void> }
  libs?: MailLibraries
  llm: () => MailLlm | undefined
  knowledge?: MailKnowledge
}): MailWiring {
  const libs = options.libs ?? realLibraries()
  const secrets = vaultSecrets(options.vault)
  const store = MailStore.open(join(options.dataDir, 'mailbox'), name => secrets.exists(name))
  const channels: MailChannels = {
    imap: (account, secret) => Promise.resolve(imapClient(libs.imap, account, secret)),
    pop3: account => Promise.resolve(pop3Lines(libs.socket, account)),
    smtp: (account, secret) => Promise.resolve(smtpTransport(libs.smtp, account, secret)),
    secret: async (account, kind) => await secrets.get(`mailbox-${account.id}-${kind}`) ?? '',
  }
  const engine = new MailEngine({
    store,
    secrets,
    channels,
    generation: createGeneration(options.llm),
    parse: messageParser(libs.parse),
    personas: async () => (options.knowledge === undefined ? [] : options.knowledge.personas()),
    knowledge: async query => (options.knowledge === undefined ? '' : options.knowledge.knowledge(query)),
  })
  return { store, engine, libs, secrets }
}

/** 每分钟检查一次到点的账号；返回停止函数。 */
export function startMailTimer(engine: MailEngine, warn: (message: string) => void, intervalMs = 60000): () => void {
  const timer = setInterval(() => {
    engine.runDue().catch((error: unknown) => {
      warn(error instanceof Error ? error.message : typeof error === 'string' ? error : '邮箱定时器异常')
    })
  }, intervalMs)
  return () => {
    clearInterval(timer)
  }
}
