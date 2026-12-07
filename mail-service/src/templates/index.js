import { readdirSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Handlebars from 'handlebars';

const TEMPLATES_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)));

const cache = new Map();

function carregarTemplates() {
  if (cache.size > 0) return cache;

  const arquivos = readdirSync(TEMPLATES_DIR).filter((f) => f.endsWith('.hbs'));
  for (const arquivo of arquivos) {
    const nome = basename(arquivo, '.hbs');
    if (nome === 'layout') continue;
    const conteudo = readFileSync(resolve(TEMPLATES_DIR, arquivo), 'utf8');
    cache.set(nome, Handlebars.compile(conteudo));
  }
  return cache;
}

function getLayout() {
  const caminhoLayout = resolve(TEMPLATES_DIR, 'layout.hbs');
  const conteudo = readFileSync(caminhoLayout, 'utf8');
  return Handlebars.compile(conteudo);
}

export function listarTemplatesDisponiveis() {
  return Array.from(carregarTemplates().keys());
}

export function renderizarTemplate(nome, data = {}, subject = '') {
  const templates = carregarTemplates();
  const templateFn = templates.get(nome);
  if (!templateFn) {
    throw new Error(`Template "${nome}" não encontrado.`);
  }

  const corpoHtml = templateFn(data);
  const layoutFn = getLayout();
  const html = layoutFn({
    subject,
    sistema: data.sistema || 'Portal Gateway UFPB',
    ano: new Date().getFullYear(),
    body: corpoHtml
  });

  const text = corpoHtml
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { html, text };
}
