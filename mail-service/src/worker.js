import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import nodemailer from 'nodemailer';
import { Worker } from 'bullmq';
import { CONFIG } from './config.js';
import { getRedisConnection, fecharFila } from './queue.js';
import { renderizarTemplate } from './templates/index.js';

let transporter = null;
let workerInstance = null;

export function getTransporter() {
  if (!transporter) {
    const transportConfig = {
      host: CONFIG.smtp.host,
      port: CONFIG.smtp.port,
      secure: CONFIG.smtp.secure,
      pool: true,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000
    };

    if (CONFIG.smtp.user && CONFIG.smtp.pass) {
      transportConfig.auth = {
        user: CONFIG.smtp.user,
        pass: CONFIG.smtp.pass
      };
    }

    transporter = nodemailer.createTransport(transportConfig);
  }
  return transporter;
}

export async function verificarSmtp() {
  try {
    await getTransporter().verify();
    return true;
  } catch {
    return false;
  }
}

export async function processarJobEmail(job, mailTransport = getTransporter()) {
  const { to, cc, bcc, replyTo, subject, template, data, html, text } = job.data;

  let corpoHtml = html;
  let corpoText = text;

  if (template) {
    const renderizado = renderizarTemplate(template, data, subject);
    corpoHtml = renderizado.html;
    corpoText = corpoText || renderizado.text;
  }

  const info = await mailTransport.sendMail({
    from: CONFIG.smtp.from,
    to,
    cc,
    bcc,
    replyTo,
    subject,
    html: corpoHtml || undefined,
    text: corpoText || undefined
  });

  return {
    messageId: info.messageId,
    accepted: info.accepted,
    rejected: info.rejected
  };
}

export function iniciarWorker() {
  if (workerInstance) return workerInstance;

  workerInstance = new Worker(
    CONFIG.queueName,
    async (job) => processarJobEmail(job),
    {
      connection: getRedisConnection(),
      concurrency: CONFIG.workerConcurrency
    }
  );

  workerInstance.on('completed', (job, result) => {
    console.log(`[mail-worker] Job ${job.id} enviado (${result?.messageId || 'sem messageId'})`);
  });

  workerInstance.on('failed', (job, err) => {
    console.error(
      `[mail-worker] Job ${job?.id} falhou (tentativa ${job?.attemptsMade}): ${err.message}`
    );
  });

  return workerInstance;
}

export async function fecharWorker() {
  if (workerInstance) {
    await workerInstance.close();
    workerInstance = null;
  }
  if (transporter) {
    transporter.close();
    transporter = null;
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  iniciarWorker();
  console.log(`[mail-worker] Worker iniciado na fila "${CONFIG.queueName}"`);

  const encerrar = async () => {
    await fecharWorker();
    await fecharFila();
    process.exit(0);
  };
  process.on('SIGINT', encerrar);
  process.on('SIGTERM', encerrar);
}
