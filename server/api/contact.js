const { Resend } = require('resend');
const { mailFrom, adminEmail } = require('../api-util/emailSender');
const L = require('../api-util/emailLayout');

/**
 * POST /api/contact
 * Sends a contact form email using Resend.
 * Required env var:
 *   RESEND_API_KEY   — get it at resend.com
 * Optional:
 *   CONTACT_RECIPIENT  destinatário das notificações internas
 */
module.exports = async (req, res) => {
  const { name, email, phonePrefix, phone, subject, message } = req.body || {};

  if (!name || !email || !subject || !message || !phone) {
    return res.status(400).json({ error: 'Por favor preencha os campos obrigatórios.' });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const recipient = adminEmail();

  if (!apiKey) {
    console.log('[ContactForm] New message (RESEND_API_KEY not configured):');
    console.log(`  Name: ${name}`);
    console.log(`  Email: ${email}`);
    console.log(`  Subject: ${subject}`);
    console.log(`  Message: ${message}`);
    return res.status(200).json({ success: true });
  }

  try {
    const resend = new Resend(apiKey);

    // O nome, o assunto e a mensagem vêm do formulário: tudo escapado.
    const envio = await resend.emails.send({
      from: mailFrom('Contacto'),
      reply_to: email,
      to: [recipient],
      subject: `[Contacto] ${subject}`,
      html: L.moldura({
        titulo: 'Nova mensagem de contacto',
        preheader: `${name}: ${subject}`,
        corpo:
          L.ficha([
            ['Nome', name],
            ['Email', email],
            ['Telefone', phone ? `${phonePrefix || '+351'} ${phone}` : null],
            ['Assunto', subject],
          ]) +
          L.caixa(L.escapeHtml(message || '').replace(/\n/g, '<br />')) +
          L.p('<span style="font-size:13px;">Pode responder diretamente a este email.</span>'),
      }),
    });
    // O Resend recusa sem lançar exceção: sem isto a pessoa via "enviado" e a
    // mensagem perdia-se.
    if (envio?.error) {
      console.error('[ContactForm] o Resend recusou:', envio.error.message || envio.error);
      return res.status(500).json({ error: 'Erro ao enviar a mensagem. Tente novamente.' });
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[ContactForm] Resend error:', err.message);
    return res.status(500).json({ error: 'Erro ao enviar a mensagem. Tente novamente.' });
  }
};
