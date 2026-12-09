const { Resend } = require('resend');
const { mailFrom, isEnglish, t, adminEmail: adminAddress } = require('../api-util/emailSender');
const L = require('../api-util/emailLayout');

// O logótipo vem da moldura comum (api-util/emailLayout.js).

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/newsletter
 * Stores a newsletter subscription and notifies admin.
 * Required env var:
 *   RESEND_API_KEY
 * Optional:
 *   CONTACT_RECIPIENT  destinatário das notificações internas
 */
module.exports = async (req, res) => {
  const { email, locale } = req.body || {};

  if (!email || !EMAIL_REGEX.test(email)) {
    return res.status(400).json({ error: 'Email inválido.' });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const adminEmail = adminAddress();
  const en = isEnglish(locale);

  if (!apiKey) {
    console.log(`[Newsletter] New subscriber (RESEND_API_KEY not configured): ${email}`);
    return res.status(200).json({ success: true });
  }

  try {
    const resend = new Resend(apiKey);

    await Promise.all([
      // Confirmation to subscriber
      resend.emails.send({
        from: mailFrom(),
        to: [email],
        subject: t(en, 'Subscrição confirmada — Venue1Hub', 'Subscription confirmed — Venue1Hub'),
        html: L.moldura({
          en,
          titulo: t(en, 'Obrigado por subscrever', 'Thanks for subscribing'),
          corpo:
            L.p(
              t(
                en,
                'Está agora na lista da newsletter da <strong>Venue1Hub</strong>. Vai receber novidades sobre espaços e serviços, ofertas e ideias para o seu próximo evento.',
                "You're now on the <strong>Venue1Hub</strong> newsletter list. You'll get news about venues and services, offers and ideas for your next event."
              )
            ) +
            L.p(
              `<span style="font-size:13px;">${t(
                en,
                'Pode cancelar a subscrição quando quiser: basta escrever-nos para',
                'You can unsubscribe at any time: just write to'
              )} <a href="mailto:mail@venue1hub.com" style="color:${L.COR.texto};">mail@venue1hub.com</a>.</span>`
            ),
          preheader: t(en, 'A sua subscrição está confirmada.', 'Your subscription is confirmed.'),
        }),
      }),
      // Notification to admin
      resend.emails.send({
        from: mailFrom('Newsletter'),
        to: [adminEmail],
        subject: '[Venue1Hub] Nova subscrição de newsletter',
        html: L.moldura({
          titulo: 'Nova subscrição da newsletter',
          corpo:
            L.p('Um novo utilizador subscreveu a newsletter:') +
            L.caixa(`<strong>${L.escapeHtml(email)}</strong>`),
          preheader: `Nova subscrição: ${email}`,
        }),
      }),
    ]);

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[Newsletter] Resend error:', err.message);
    return res.status(500).json({ error: 'Erro ao processar subscrição. Tente novamente.' });
  }
};
