import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { CONFIG } from './config.js';
import { autenticarRequisicao } from './auth.js';
import {
  enfileirarEmail,
  consultarStatusEmail,
  verificarSaudeRedis,
  fecharFila
} from './queue.js';
import { iniciarWorker, fecharWorker, verificarSmtp } from './worker.js';
import { listarTemplatesDisponiveis } from './templates/index.js';

function enviarJson(res, status, dados) {
  const corpo = JSON.stringify(dados);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(corpo);
}

function lerCorpoJson(req) {
  return new Promise((resolvePromise, reject) => {
    const partes = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 256 * 1024) {
        reject(new Error('Payload muito grande'));
        return;
      }
      partes.push(chunk);
    });
    req.on('end', () => {
      if (!partes.length) return resolvePromise({});
      try {
        resolvePromise(JSON.parse(Buffer.concat(partes).toString('utf8')));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

function validarEmailPayload(body) {
  const erros = [];
  const destinatario = body?.to;

  const temDestinatarioValido =
    (typeof destinatario === 'string' && destinatario.includes('@')) ||
    (Array.isArray(destinatario) &&
      destinatario.length > 0 &&
      destinatario.every((item) => typeof item === 'string' && item.includes('@')));

  if (!temDestinatarioValido) {
    erros.push('Campo "to" deve ser um e-mail válido ou lista de e-mails.');
  }

  if (typeof body?.subject !== 'string' || !body.subject.trim()) {
    erros.push('Campo "subject" é obrigatório.');
  }

  const temTemplate = typeof body?.template === 'string' && body.template.trim().length > 0;
  const temConteudoDireto =
    (typeof body?.html === 'string' && body.html.trim().length > 0) ||
    (typeof body?.text === 'string' && body.text.trim().length > 0);

  if (!temTemplate && !temConteudoDireto) {
    erros.push('Informe "template" ou conteúdo em "html"/"text".');
  }

  if (temTemplate && !listarTemplatesDisponiveis().includes(body.template.trim())) {
    erros.push(`Template "${body.template}" não encontrado.`);
  }

  return erros;
}

export function criarServidorMail({
  enfileirar = enfileirarEmail,
  consultarStatus = consultarStatusEmail,
  checarRedis = verificarSaudeRedis,
  checarSmtp = verificarSmtp
} = {}) {
  return createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const caminho = url.pathname;

    if (req.method === 'GET' && caminho === '/health') {
      const [redisOk, smtpOk] = await Promise.all([checarRedis(), checarSmtp()]);
      const status = redisOk ? 200 : 503;
      return enviarJson(res, status, {
        status: redisOk ? 'ok' : 'degraded',
        redis: redisOk ? 'up' : 'down',
        smtp: smtpOk ? 'up' : 'down'
      });
    }

    if (req.method === 'GET' && caminho === '/api/templates') {
      if (!autenticarRequisicao(req)) {
        return enviarJson(res, 401, { error: 'Não autorizado.' });
      }
      return enviarJson(res, 200, { templates: listarTemplatesDisponiveis() });
    }

    if (req.method === 'POST' && caminho === '/api/emails/send') {
      if (!autenticarRequisicao(req)) {
        return enviarJson(res, 401, { error: 'Não autorizado.' });
      }

      let body;
      try {
        body = await lerCorpoJson(req);
      } catch (err) {
        return enviarJson(res, 400, { error: err.message });
      }

      const erros = validarEmailPayload(body);
      if (erros.length > 0) {
        return enviarJson(res, 422, { error: 'Payload inválido.', details: erros });
      }

      try {
        const resultado = await enfileirar({
          to: body.to,
          cc: body.cc,
          bcc: body.bcc,
          replyTo: body.replyTo,
          subject: body.subject.trim(),
          template: body.template?.trim() || null,
          data: body.data && typeof body.data === 'object' ? body.data : {},
          html: body.html || null,
          text: body.text || null,
          idempotencyKey: body.idempotencyKey || null,
          origin: body.origin || 'unknown'
        });
        return enviarJson(res, 202, resultado);
      } catch (err) {
        console.error('[mail-service] Erro ao enfileirar e-mail:', err);
        return enviarJson(res, 500, { error: 'Falha ao enfileirar e-mail.' });
      }
    }

    if (req.method === 'GET' && caminho.startsWith('/api/emails/')) {
      if (!autenticarRequisicao(req)) {
        return enviarJson(res, 401, { error: 'Não autorizado.' });
      }
      const jobId = decodeURIComponent(caminho.slice('/api/emails/'.length)).trim();
      if (!jobId) {
        return enviarJson(res, 400, { error: 'ID do job obrigatório.' });
      }

      try {
        const status = await consultarStatus(jobId);
        if (!status) {
          return enviarJson(res, 404, { error: 'Envio não encontrado.' });
        }
        return enviarJson(res, 200, status);
      } catch (err) {
        console.error('[mail-service] Erro ao consultar status:', err);
        return enviarJson(res, 500, { error: 'Falha ao consultar status.' });
      }
    }

    return enviarJson(res, 404, { error: 'Rota não encontrada.' });
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const servidor = criarServidorMail();
  if (CONFIG.embeddedWorker) {
    iniciarWorker();
  }

  servidor.listen(CONFIG.port, CONFIG.host, () => {
    console.log(`[mail-service] API rodando em http://${CONFIG.host}:${CONFIG.port}`);
    console.log(`[mail-service] SMTP: ${CONFIG.smtp.host}:${CONFIG.smtp.port}`);
  });

  const encerrar = async () => {
    console.log('[mail-service] Encerrando serviço...');
    servidor.close();
    await fecharWorker();
    await fecharFila();
    process.exit(0);
  };

  process.on('SIGINT', encerrar);
  process.on('SIGTERM', encerrar);
}
