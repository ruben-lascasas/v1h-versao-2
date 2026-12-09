const { Resend } = require('resend');
const { mailFrom, adminEmail } = require('../api-util/emailSender');
const L = require('../api-util/emailLayout');

/**
 * POST /api/feedback
 * Sends a feedback email using Resend.
 * Required env var:
 *   RESEND_API_KEY     — get it at resend.com
 * Optional:
 *   REPORTS_TO_EMAIL   opcional; sem ele usa CONTACT_RECIPIENT
 */
module.exports = async (req, res) => {
  const {
    name = '',
    email = '',
    subject = '',
    message = '',
    satisfaction = '',
    category = '',
    rating = 0,
  } = req.body || {};

  if (!email || !message) {
    return res.status(400).json({ error: 'Por favor preencha o email e a mensagem.' });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const recipient = process.env.REPORTS_TO_EMAIL || adminEmail();

  if (!apiKey) {
    console.log('[Feedback] New feedback (RESEND_API_KEY not configured):');
    console.log(`  From: ${name} <${email}>`);
    console.log(`  Subject: ${subject}`);
    console.log(`  Message: ${message}`);
    return res.status(200).json({ success: true });
  }

  try {
    const resend = new Resend(apiKey);


    const ratingStars = Number.isFinite(Number(rating)) && Number(rating) > 0
      ? `${Number(rating)}/5 ★`
      : '—';

    const envio = await resend.emails.send({
      from: mailFrom('Feedback'),
      reply_to: email,
      to: [recipient],
      subject: `[Feedback] ${subject || '(sem assunto)'}`,
      html: L.moldura({
        titulo: 'Novo feedback',
        preheader: subject || 'Novo feedback',
        corpo:
          L.ficha([
            ['Satisfação', satisfaction || '—'],
            ['Categoria', category || '—'],
            ['Recomendação', ratingStars],
            ['Email', email || '—'],
            [
              'Data',
              new Date().toLocaleString('pt-PT', {
                timeZone: 'Europe/Lisbon',
                dateStyle: 'short',
                timeStyle: 'short',
              }),
            ],
          ]) +
          L.caixa(L.escapeHtml(message || '').replace(/\n/g, '<br />')) +
          L.p('<span style="font-size:13px;">Pode responder diretamente a este email.</span>'),
      }),
    });
    if (envio?.error) {
      console.error('[Feedback] o Resend recusou:', envio.error.message || envio.error);
      return res.status(500).json({ error: 'Erro ao enviar o feedback. Tente novamente.' });
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[Feedback] Resend error:', err.message);
    return res.status(500).json({ error: 'Erro ao enviar o feedback. Tente novamente.' });
  }
};
