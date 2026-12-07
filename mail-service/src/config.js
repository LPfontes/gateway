import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(fileURLToPath(new URL('..', import.meta.url)));

function carregarEnv() {
  for (const caminho of [resolve(RAIZ, '.env'), resolve(RAIZ, '../.env')]) {
    if (!existsSync(caminho)) continue;
    const linhas = readFileSync(caminho, 'utf8').split(/\r?\n/);
    for (const linha of linhas) {
      const limpa = linha.trim();
      if (!limpa || limpa.startsWith('#')) continue;
      const idx = limpa.indexOf('=');
      if (idx < 1) continue;
      const chave = limpa.slice(0, idx).trim();
      const valor = limpa.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
      if (process.env[chave] === undefined) process.env[chave] = valor;
    }
  }
}

carregarEnv();

export const CONFIG = {
  port: Number(process.env.MAIL_PORT ?? 4100),
  host: process.env.MAIL_HOST ?? '0.0.0.0',
  apiKey: process.env.MAIL_API_KEY || process.env.SSO_SECRET || 'dev-mail-secret',
  redisUrl: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  queueName: process.env.MAIL_QUEUE_NAME || 'ufpb-emails',
  embeddedWorker: process.env.MAIL_EMBEDDED_WORKER !== 'false',
  workerConcurrency: Number(process.env.MAIL_WORKER_CONCURRENCY ?? 5),
  smtp: {
    host: process.env.SMTP_HOST || '127.0.0.1',
    port: Number(process.env.SMTP_PORT ?? 1025),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || 'Portal UFPB <noreply@ufpb.local>'
  }
};
