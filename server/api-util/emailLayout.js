/**
 * A moldura única dos emails da Venue1Hub.
 *
 * Cada módulo tinha a sua (`envolver` nas reservas e nos anúncios, `layout` na
 * verificação, `moldura` nas resoluções, HTML à mão nas tarefas), todas sem
 * logótipo e com rodapés diferentes. Quem recebia dois emails seguidos da
 * plataforma não percebia que vinham do mesmo sítio.
 *
 * Regras de email, que não são as da web:
 *   - estilos sempre inline e tabelas para a estrutura (o Outlook ignora
 *     flex, grid e quase todo o CSS de <style>);
 *   - imagens com largura e altura em atributo, e texto alternativo;
 *   - um "preheader" escondido: é o texto que as caixas de correio mostram ao
 *     lado do assunto, em vez do primeiro texto que encontrarem.
 *
 * O logótipo vem de public/static/media/V1H-LOGO-WHITE.png, servido com
 * Cross-Origin-Resource-Policy aberto (server/index.js) para os webmails o
 * poderem carregar.
 */

const COR = {
  fundo: '#F5F0EB',
  faixa: '#2E2E2E',
  texto: '#2E2E2E',
  textoSuave: '#5c5650',
  discreto: '#8a8178',
  linha: '#E4D9CB',
  realce: '#BAA38A',
};

const FONTE = "'Century Gothic', 'Trebuchet MS', Arial, Helvetica, sans-serif";

const raiz = () =>
  (process.env.REACT_APP_MARKETPLACE_ROOT_URL || 'https://venue1hub.com').replace(/\/$/, '');

const escapeHtml = s =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const t = (en, pt, eng) => (en ? eng : pt);

/** Parágrafo. `html` já vem escapado por quem o monta. */
const p = html =>
  `<p style="margin:0 0 14px;font-family:${FONTE};font-size:15px;line-height:1.65;color:${COR.textoSuave};">${html}</p>`;

const h1 = texto =>
  `<h1 style="margin:0 0 16px;font-family:${FONTE};font-size:22px;line-height:1.3;font-weight:bold;color:${COR.texto};">${escapeHtml(texto)}</h1>`;

const botao = (href, texto) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 4px;">
    <tr><td style="border-radius:6px;background:${COR.faixa};">
      <a href="${escapeHtml(href)}" style="display:inline-block;padding:13px 24px;font-family:${FONTE};font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:6px;">${escapeHtml(texto)}</a>
    </td></tr>
  </table>`;

/** Quadro de rótulo → valor (dados de uma reserva, por exemplo). */
const ficha = linhas => {
  const validas = (linhas || []).filter(l => l && l[1] != null && l[1] !== '');
  if (!validas.length) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:4px 0 16px;border-collapse:collapse;font-family:${FONTE};font-size:14px;">
    ${validas
      .map(
        ([rotulo, valor]) => `<tr>
        <td style="padding:8px 12px 8px 0;border-bottom:1px solid ${COR.linha};color:${COR.discreto};width:40%;vertical-align:top;">${escapeHtml(rotulo)}</td>
        <td style="padding:8px 0;border-bottom:1px solid ${COR.linha};color:${COR.texto};font-weight:bold;vertical-align:top;">${escapeHtml(valor)}</td>
      </tr>`
      )
      .join('')}
  </table>`;
};

/** Caixa de destaque: uma citação, um motivo de recusa, uma mensagem. */
const caixa = (html, { tom = 'neutro' } = {}) => {
  const cores =
    tom === 'alerta'
      ? { fundo: '#FCF2EE', borda: '#C98C7A', texto: '#8E3220' }
      : { fundo: '#F9F6F2', borda: COR.realce, texto: COR.texto };
  return `<div style="margin:0 0 16px;padding:14px 16px;background:${cores.fundo};border-left:3px solid ${cores.borda};font-family:${FONTE};font-size:14px;line-height:1.6;color:${cores.texto};">${html}</div>`;
};

/**
 * Lista de anúncios (ou outros itens com ligação): título a negrito com link e,
 * por baixo, um detalhe discreto ("2 novos favoritos", "500,00 € por dia").
 *
 * @param {Array<{titulo: string, url: string, detalhe?: string}>} itens
 */
const listaDeLigacoes = itens => {
  const validos = (itens || []).filter(i => i && i.titulo && i.url);
  if (!validos.length) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:4px 0 16px;border-collapse:collapse;font-family:${FONTE};">
    ${validos
      .map(
        i => `<tr><td style="padding:10px 0;border-bottom:1px solid ${COR.linha};">
        <a href="${escapeHtml(i.url)}" style="font-size:15px;font-weight:bold;color:${COR.texto};text-decoration:none;">${escapeHtml(i.titulo)}</a>
        ${i.detalhe ? `<div style="margin-top:2px;font-size:13px;color:${COR.discreto};">${escapeHtml(i.detalhe)}</div>` : ''}
      </td></tr>`
      )
      .join('')}
  </table>`;
};

/** "Olá Ana," — ou só "Olá," quando não há nome. */
const saudacao = (en, nome) => {
  const n = String(nome || '').trim();
  return en ? (n ? `Hi ${escapeHtml(n)},` : 'Hi,') : n ? `Olá ${escapeHtml(n)},` : 'Olá,';
};

/** Endereço de um anúncio, com o slug que o site espera. */
const urlAnuncio = (id, titulo) => {
  const slug =
    String(titulo || 'anuncio')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'anuncio';
  return `${raiz()}/l/${slug}/${id}`;
};

/**
 * O documento completo.
 *
 * @param {Object} o
 * @param {boolean} [o.en] inglês em vez de português
 * @param {string} o.titulo título do email (h1) — também usado no <title>
 * @param {string} o.corpo HTML já montado com p/botao/ficha/caixa
 * @param {string} [o.preheader] texto da pré-visualização na caixa de correio
 * @param {string} [o.rodape] linha extra no rodapé (ex.: "Centro de Resolução")
 * @param {boolean} [o.semTitulo] não pôr o h1 (para quem já o põe no corpo)
 */
const moldura = ({ en = false, titulo, corpo, preheader, rodape, semTitulo = false }) => {
  const base = raiz();
  const logo = `${base}/static/media/V1H-LOGO-WHITE.png`;
  const pre = preheader || '';
  return `<!DOCTYPE html>
<html lang="${en ? 'en' : 'pt'}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light only" />
<title>${escapeHtml(titulo)}</title>
</head>
<body style="margin:0;padding:0;background:${COR.fundo};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${COR.fundo};font-size:1px;line-height:1px;">${escapeHtml(pre)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COR.fundo};">
  <tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
      <tr><td style="background:${COR.faixa};border-radius:10px 10px 0 0;padding:22px 28px;">
        <a href="${escapeHtml(base)}" style="text-decoration:none;">
          <img src="${escapeHtml(logo)}" width="190" height="32" alt="Venue1Hub" style="display:block;border:0;width:190px;height:32px;" />
        </a>
      </td></tr>
      <tr><td style="background:#ffffff;padding:32px 28px 28px;border-radius:0 0 10px 10px;font-family:${FONTE};font-size:15px;line-height:1.65;color:${COR.textoSuave};">
        ${semTitulo ? '' : h1(titulo)}
        ${corpo}
      </td></tr>
      <tr><td style="padding:20px 28px 8px;font-family:${FONTE};font-size:12px;line-height:1.6;color:${COR.discreto};text-align:center;">
        ${rodape ? `${escapeHtml(rodape)}<br />` : ''}
        ${t(
          en,
          'Esta mensagem foi enviada automaticamente pela Venue1Hub.',
          'This message was sent automatically by Venue1Hub.'
        )}<br />
        <a href="${escapeHtml(base)}" style="color:${COR.discreto};">venue1hub.com</a>
        &nbsp;·&nbsp;
        <a href="${escapeHtml(`${base}/contact`)}" style="color:${COR.discreto};">${t(en, 'Contacto', 'Contact')}</a>
        &nbsp;·&nbsp;
        <a href="mailto:mail@venue1hub.com" style="color:${COR.discreto};">mail@venue1hub.com</a>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
};

module.exports = {
  moldura,
  p,
  h1,
  botao,
  ficha,
  caixa,
  listaDeLigacoes,
  saudacao,
  urlAnuncio,
  escapeHtml,
  t,
  COR,
  FONTE,
  raiz,
};
