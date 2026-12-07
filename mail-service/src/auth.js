import { timingSafeEqual } from 'node:crypto';
import { CONFIG } from './config.js';

/**
 * Extrai e valida o segredo de autenticação interna da requisição.
 * Aceita `Authorization: Bearer <token>` ou cabeçalho `x-api-key`.
 */
export function autenticarRequisicao(req, expectedKey = CONFIG.apiKey) {
  if (!expectedKey) return false;

  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const apiKeyHeader = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
  const fornecido = bearer || apiKeyHeader;

  if (!fornecido) return false;

  const bufA = Buffer.from(fornecido);
  const bufB = Buffer.from(expectedKey);
  if (bufA.length !== bufB.length) return false;

  return timingSafeEqual(bufA, bufB);
}
