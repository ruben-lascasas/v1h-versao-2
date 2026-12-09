/**
 * Emails das denúncias (de anúncio e de utilizador).
 *
 * As duas rotas tinham cada uma uma cópia do mesmo HTML, com a hora formatada
 * no fuso do servidor (UTC no Render) — numa denúncia feita às 15h de Lisboa
 * em agosto, o email dizia 14h. Agora há uma só versão, na moldura comum, com
 * a hora de Lisboa.
 */

const L = require('./emailLayout');

const agora = en =>
  new Date().toLocaleString(en ? 'en-GB' : 'pt-PT', {
    timeZone: 'Europe/Lisbon',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const TIPOS = {
  anuncio: { pt: 'anúncio', en: 'listing', rotuloPt: 'Anúncio denunciado', rotuloEn: 'Reported listing' },
  utilizador: {
    pt: 'utilizador',
    en: 'user',
    rotuloPt: 'Utilizador denunciado',
    rotuloEn: 'Reported user',
  },
};

/**
 * Para a equipa.
 *
 * @param {Object} d
 * @param {'anuncio'|'utilizador'} d.tipo
 * @param {string} d.alvo        título do anúncio ou nome do utilizador
 * @param {string} d.alvoId
 * @param {string} d.alvoUrl
 * @param {string} d.motivo
 * @param {string} d.descricao
 * @param {string} d.denuncianteEmail
 * @param {string} d.denuncianteId
 */
const paraEquipa = dados => {
  // O link vem do browser de quem denuncia: só entra se for do nosso domínio.
  const urlDoSite = u => (typeof u === 'string' && u.startsWith(`${L.raiz()}/`) ? u : null);
  const d = { ...dados, alvoUrl: urlDoSite(dados.alvoUrl) };
  const tipo = TIPOS[d.tipo] || TIPOS.anuncio;
  const subject = `[Denúncia de ${tipo.pt}] ${d.alvo || '(sem nome)'} — ${d.motivo}`;
  const html = L.moldura({
    titulo: `Nova denúncia de ${tipo.pt}`,
    preheader: `${d.alvo || '(sem nome)'} — ${d.motivo}`,
    corpo:
      L.ficha([
        [d.tipo === 'utilizador' ? 'Utilizador' : 'Anúncio', d.alvo || '(sem nome)'],
        ['ID', d.alvoId],
        ['Link', d.alvoUrl],
        ['Motivo', d.motivo],
        ['Denunciante', `${d.denuncianteEmail || ''}${d.denuncianteId ? ` (${d.denuncianteId})` : ''}`],
        ['Data', agora(false)],
      ]) +
      L.caixa(
        `<strong>Descrição</strong><br />${L.escapeHtml(d.descricao || '(sem descrição adicional)').replace(
          /\n/g,
          '<br />'
        )}`,
        { tom: 'alerta' }
      ) +
      (d.alvoUrl ? L.botao(d.alvoUrl, d.tipo === 'utilizador' ? 'Abrir o perfil' : 'Abrir o anúncio') : '') +
      L.p(
        `<span style="font-size:13px;">Para agir, use a Sharetribe Console. Pode responder a este email para falar com quem denunciou.</span>`
      ),
  });
  return { subject, html };
};

/** Confirmação para quem denunciou. */
const paraDenunciante = ({ en, tipo: tipoChave, alvo, motivo, descricao }) => {
  const tipo = TIPOS[tipoChave] || TIPOS.anuncio;
  const subject = en
    ? `We received your report: ${alvo || tipo.en}`
    : `Recebemos a sua denúncia: ${alvo || tipo.pt}`;
  const html = L.moldura({
    en,
    titulo: L.t(en, 'Recebemos a sua denúncia', 'We received your report'),
    preheader: subject,
    corpo:
      L.p(L.t(en, 'Olá,', 'Hi,')) +
      L.p(
        L.t(
          en,
          'Obrigado por nos avisar. A equipa da Venue1Hub vai analisar a denúncia. Se precisarmos de mais informação, contactamo-lo por email; caso contrário, não tem de fazer mais nada.',
          "Thank you for letting us know. The Venue1Hub team will review your report. If we need more information we'll contact you by email; otherwise there's nothing else you need to do."
        )
      ) +
      L.ficha([
        [en ? tipo.rotuloEn : tipo.rotuloPt, alvo],
        [L.t(en, 'Motivo', 'Reason'), motivo],
        [L.t(en, 'Data', 'Date'), agora(en)],
      ]) +
      (descricao
        ? L.caixa(
            `<strong>${L.t(en, 'Descrição enviada', 'Description you sent')}</strong><br />${L.escapeHtml(
              descricao
            ).replace(/\n/g, '<br />')}`
          )
        : '') +
      L.p(
        `<span style="font-size:13px;">${L.t(
          en,
          'Se não foi você a fazer esta denúncia, responda a este email para podermos verificar.',
          "If you didn't send this report, reply to this email so we can look into it."
        )}</span>`
      ),
  });
  return { subject, html };
};

module.exports = { paraEquipa, paraDenunciante };
