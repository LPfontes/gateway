import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { autenticarRequisicao } from '../src/auth.js';
import { listarTemplatesDisponiveis, renderizarTemplate } from '../src/templates/index.js';
import { criarServidorMail } from '../src/server.js';
import { processarJobEmail } from '../src/worker.js';

test('autenticarRequisicao valida Bearer e x-api-key corretamente', () => {
  assert.equal(autenticarRequisicao({ headers: { authorization: 'Bearer segredo' } }, 'segredo'), true);
  assert.equal(autenticarRequisicao({ headers: { 'x-api-key': 'segredo' } }, 'segredo'), true);
  assert.equal(autenticarRequisicao({ headers: { authorization: 'Bearer errado' } }, 'segredo'), false);
  assert.equal(autenticarRequisicao({ headers: {} }, 'segredo'), false);
});

test('renderizarTemplate renderiza templates disponíveis e falha para inexistente', () => {
  const disponiveis = listarTemplatesDisponiveis();
  assert.ok(disponiveis.includes('notificacao'));
  assert.ok(disponiveis.includes('boas-vindas'));
  assert.ok(disponiveis.includes('redefinir-senha'));

  const res = renderizarTemplate(
    'notificacao',
    { nome: 'Maria', mensagem: 'Seu documento foi aprovado.', sistema: 'SPD' },
    'Aviso SPD'
  );
  assert.match(res.html, /Maria/);
  assert.match(res.html, /Seu documento foi aprovado\./);
  assert.match(res.text, /Maria/);

  assert.throws(() => renderizarTemplate('inexistente', {}, 'Teste'));
});

test('processarJobEmail envia e-mail renderizado via transporter', async () => {
  let enviado = null;
  const mockTransport = {
    async sendMail(mailOptions) {
      enviado = mailOptions;
      return { messageId: 'msg-123', accepted: [mailOptions.to], rejected: [] };
    }
  };

  const resultado = await processarJobEmail(
    {
      data: {
        to: 'docente@ufpb.br',
        subject: 'Bem-vindo',
        template: 'boas-vindas',
        data: { nome: 'João', usuario: '123456' }
      }
    },
    mockTransport
  );

  assert.equal(resultado.messageId, 'msg-123');
  assert.equal(enviado.to, 'docente@ufpb.br');
  assert.equal(enviado.subject, 'Bem-vindo');
  assert.match(enviado.html, /João/);
});

test('API HTTP valida autenticação, payload e enfileira e-mail', async () => {
  const originalKey = CONFIG.apiKey;
  CONFIG.apiKey = 'chave-teste';

  const servidor = criarServidorMail({
    checarRedis: async () => true,
    checarSmtp: async () => true,
    enfileirar: async (payload) => ({ jobId: payload.idempotencyKey || 'job-1', status: 'queued' }),
    consultarStatus: async (id) =>
      id === 'job-1' ? { jobId: 'job-1', status: 'completed', attemptsMade: 1 } : null
  });

  await new Promise((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  const { port } = servidor.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Healthcheck público
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, 'ok');

    // 2. Sem autenticação -> 401
    const unauthRes = await fetch(`${baseUrl}/api/emails/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: 'a@b.com', subject: 'Oi', text: 'Olá' })
    });
    assert.equal(unauthRes.status, 401);

    // 3. Payload inválido -> 422
    const invalidRes = await fetch(`${baseUrl}/api/emails/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer chave-teste'
      },
      body: JSON.stringify({ to: 'invalido', subject: '' })
    });
    assert.equal(invalidRes.status, 422);

    // 4. Envio válido -> 202
    const okRes = await fetch(`${baseUrl}/api/emails/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer chave-teste'
      },
      body: JSON.stringify({
        to: 'docente@ufpb.br',
        subject: 'Notificação',
        template: 'notificacao',
        data: { nome: 'Ana', mensagem: 'Teste' },
        idempotencyKey: 'evt-99'
      })
    });
    assert.equal(okRes.status, 202);
    const okJson = await okRes.json();
    assert.equal(okJson.jobId, 'evt-99');
    assert.equal(okJson.status, 'queued');

    // 5. Consulta de status -> 200 / 404
    const statusOk = await fetch(`${baseUrl}/api/emails/job-1`, {
      headers: { Authorization: 'Bearer chave-teste' }
    });
    assert.equal(statusOk.status, 200);

    const status404 = await fetch(`${baseUrl}/api/emails/inexistente`, {
      headers: { Authorization: 'Bearer chave-teste' }
    });
    assert.equal(status404.status, 404);
  } finally {
    CONFIG.apiKey = originalKey;
    servidor.close();
  }
});
