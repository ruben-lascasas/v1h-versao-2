/**
 * Confirmação de compra de um destaque.
 *
 * Até aqui, o único sinal de que os 9,99 € tinham servido para alguma coisa era
 * o recibo do Stripe. O anfitrião pagava e não recebia nada nosso a dizer o que
 * comprou, de que anúncio, nem por quanto tempo.
 *
 * Enviado pelo webhook, depois de o pagamento estar confirmado — nunca a partir
 * do regresso do Checkout, que não prova pagamento nenhum.
 *
 * Best-effort: o destaque já está ativo quando isto corre, por isso uma falha
 * de correio não pode fazer o Stripe repetir o evento.
 */

const { Resend } = require('resend');
const L = require('./emailLayout');
const { mailFrom, isEnglish, t } = require('./emailSender');

const ROOT_URL = () => (process.env.REACT_APP_MARKETPLACE_ROOT_URL || '').replace(/\/$/, '');

const DIAS = () => {
  const raw = parseInt(process.env.FEATURED_EXPIRY_DAYS, 10);
  return Number.isNaN(raw) ? 30 : raw;
};

const escapeHtml = str =>
  String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Valor pago, formatado a partir do que o Stripe cobrou mesmo. */
const formatarTotal = (session, en) => {
  const cents = session?.amount_total;
  if (cents == null) return null;
  const moeda = (session.currency || 'eur').toUpperCase();
  try {
    return new Intl.NumberFormat(en ? 'en-GB' : 'pt-PT', {
      style: 'currency',
      currency: moeda,
    }).format(cents / 100);
  } catch (_) {
    return `${(cents / 100).toFixed(2)} ${moeda}`;
  }
};

const construir = ({ nome, titulo, total, en, listingId }) => {
  const dias = DIAS();
  const nomeAnuncio = titulo || t(en, 'o seu anúncio', 'your listing');

  // O assunto é texto simples: sem escapar (um "&" apareceria como "&amp;").
  const subject = t(en, `Destaque ativo: ${nomeAnuncio}`, `Feature active: ${nomeAnuncio}`);

  // O botão levava à página inicial. Vai ao anúncio quando sabemos qual é.
  const destino = listingId ? L.urlAnuncio(listingId, titulo) : `${ROOT_URL()}/listings`;

  const html = L.moldura({
    en,
    titulo: t(en, 'O seu anúncio está em destaque', 'Your listing is now featured'),
    preheader: subject,
    corpo:
      L.p(L.saudacao(en, nome)) +
      L.p(
        t(
          en,
          `O pagamento foi confirmado e <strong>${escapeHtml(nomeAnuncio)}</strong> já aparece na secção de destaques da página principal.`,
          `Your payment went through and <strong>${escapeHtml(nomeAnuncio)}</strong> now appears in the featured section on the home page.`
        )
      ) +
      L.ficha([
        [t(en, 'Anúncio', 'Listing'), nomeAnuncio],
        [t(en, 'Duração', 'Duration'), `${dias} ${t(en, 'dias', 'days')}`],
        [t(en, 'Valor pago', 'Amount paid'), total || null],
      ]) +
      L.p(
        t(
          en,
          'É um pagamento único, sem renovação automática. Avisamos por email três dias antes de o destaque terminar.',
          "This is a one-off payment with no automatic renewal. We'll email you three days before the feature ends."
        )
      ) +
      L.botao(destino, t(en, 'Ver o meu anúncio', 'View my listing')) +
      L.p(
        `<span style="font-size:13px;">${t(
          en,
          'O recibo do pagamento é enviado pelo Stripe.',
          'Your payment receipt comes from Stripe.'
        )}</span>`
      ),
  });

  return { subject, html };
};

/**
 * @param {Object} params
 * @param {Object} params.sdk        Integration SDK já criado pelo webhook
 * @param {string} params.userId     UUID Sharetribe de quem pagou
 * @param {string} params.listingId
 * @param {Object} params.session    sessão de Checkout, para o valor cobrado
 */
const sendDestaqueConfirmation = async ({ sdk, userId, listingId, session }) => {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn('[destaque-email] RESEND_API_KEY não está configurada — nada enviado');
    return false;
  }

  // O email do Checkout serve de recurso quando não há utilizador identificado,
  // mas o do perfil é o que importa: é para lá que vai tudo o resto.
  let email = session?.customer_details?.email || null;
  let nome = null;
  let en = false;

  if (sdk && userId) {
    try {
      const res = await sdk.users.show({ id: userId });
      const attrs = res?.data?.data?.attributes;
      email = attrs?.email || email;
      nome = attrs?.profile?.firstName || null;
      en = isEnglish(attrs?.profile);
    } catch (e) {
      console.error('[destaque-email] users.show falhou:', e?.message || e);
    }
  }

  if (!email) {
    console.error('[destaque-email] sem destinatário para', listingId);
    return false;
  }

  let titulo = null;
  if (sdk && listingId) {
    try {
      const res = await sdk.listings.show({ id: listingId });
      titulo = res?.data?.data?.attributes?.title || null;
    } catch (e) {
      console.error('[destaque-email] listings.show falhou:', e?.message || e);
    }
  }

  const { subject, html } = construir({
    nome,
    titulo,
    total: formatarTotal(session, en),
    en,
    listingId,
  });

  try {
    await new Resend(apiKey).emails.send({ from: mailFrom(), to: [email], subject, html });
    console.log(`[destaque-email] confirmação enviada → ${email}`);
    return true;
  } catch (e) {
    console.error('[destaque-email] envio falhou:', e?.message || e);
    return false;
  }
};

module.exports = { sendDestaqueConfirmation, construir };
