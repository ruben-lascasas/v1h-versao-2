const { Resend } = require('resend');
const { mailFrom, isEnglish, t, adminEmail: adminAddress } = require('../api-util/emailSender');
const L = require('../api-util/emailLayout');

// O logótipo vem da moldura comum (api-util/emailLayout.js).
const fs = require('fs');
const path = require('path');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const WAITLIST_FILE = path.join(__dirname, '../data/waitlist.json');

const saveToFile = entry => {
  try {
    let list = [];
    if (fs.existsSync(WAITLIST_FILE)) {
      list = JSON.parse(fs.readFileSync(WAITLIST_FILE, 'utf8'));
    }
    list.push(entry);
    fs.writeFileSync(WAITLIST_FILE, JSON.stringify(list, null, 2));
  } catch (e) {
    console.error('[Waitlist] Failed to save to file:', e.message);
  }
};

const formatDate = (iso, en) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const texto = d.toLocaleString(en ? 'en-GB' : 'pt-PT', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
    timeZone: 'Europe/Lisbon',
  });
  // Reservas ao dia chegam à meia-noite: a hora "00:00" só confunde.
  return texto.replace(/,? 00:00$/, '');
};

/**
 * POST /api/waitlist
 * Registers interest in a listing for specific dates.
 * Sends confirmation to the user + notification to admin.
 *
 * Body: { email, listingId, listingTitle, listingUrl, startDate, endDate }
 */
module.exports = async (req, res) => {
  const { email, listingId, listingTitle, listingUrl, startDate, endDate, locale } =
    req.body || {};

  if (!email || !EMAIL_REGEX.test(email)) {
    return res.status(400).json({ error: 'Email inválido.' });
  }
  if (!listingId || !listingTitle) {
    return res.status(400).json({ error: 'Dados do anúncio em falta.' });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const adminEmail = adminAddress();
  const en = isEnglish(locale);

  // Duas versões das datas: a do utilizador segue a língua dele, a do
  // administrador fica sempre em português para o painel ser consistente.
  const dateInfo = startDate
    ? `${formatDate(startDate, en)} → ${formatDate(endDate, en)}`
    : t(en, 'Datas não especificadas', 'No dates specified');
  const dateInfoAdmin = startDate
    ? `${formatDate(startDate, false)} → ${formatDate(endDate, false)}`
    : 'Datas não especificadas';

  saveToFile({ email, listingId, listingTitle, listingUrl: listingUrl || null, startDate: startDate || null, endDate: endDate || null, at: new Date().toISOString() });

  if (!apiKey) {
    console.log(`[Waitlist] ${email} → "${listingTitle}" | ${dateInfo}`);
    return res.status(200).json({ success: true });
  }

  try {
    const resend = new Resend(apiKey);

    await Promise.all([
      // Confirmation to the person who joined the waitlist
      resend.emails.send({
        from: mailFrom(),
        to: [email],
        subject: t(en, `Lista de espera — ${listingTitle}`, `Waiting list — ${listingTitle}`),
        html: L.moldura({
          en,
          titulo: t(en, 'Está na lista de espera', "You're on the waiting list"),
          corpo:
            L.p(
              t(
                en,
                `Ficou registado na lista de espera de <strong>${L.escapeHtml(listingTitle)}</strong>${
                  startDate ? `, para <strong>${L.escapeHtml(dateInfo)}</strong>` : ''
                }.`,
                `You've been added to the waiting list for <strong>${L.escapeHtml(listingTitle)}</strong>${
                  startDate ? `, for <strong>${L.escapeHtml(dateInfo)}</strong>` : ''
                }.`
              )
            ) +
            L.p(
              t(
                en,
                'Se houver disponibilidade, a equipa da Venue1Hub entra em contacto consigo por este email.',
                'If a slot opens up, the Venue1Hub team will contact you at this email address.'
              )
            ) +
            (listingUrl ? L.botao(listingUrl, t(en, 'Ver o anúncio', 'View the listing')) : '') +
            L.p(
              `<span style="font-size:13px;">${t(
                en,
                'Se já não precisar, não tem de fazer nada. Para qualquer dúvida, escreva-nos para',
                "If you no longer need it, there's nothing to do. Any questions, write to"
              )} <a href="mailto:mail@venue1hub.com" style="color:${L.COR.texto};">mail@venue1hub.com</a>.</span>`
            ),
          preheader: t(en, `Lista de espera: ${listingTitle}`, `Waiting list: ${listingTitle}`),
        }),
      }),

      // Notification to admin with all details
      resend.emails.send({
        from: mailFrom('Waitlist'),
        to: [adminEmail],
        subject: `[Waitlist] ${email} → "${listingTitle}"`,
        html: L.moldura({
          titulo: 'Nova entrada na lista de espera',
          corpo:
            L.ficha([
              ['Email', email],
              ['Anúncio', listingTitle],
              ['ID do anúncio', listingId],
              ['Período', dateInfoAdmin],
              ['Link', listingUrl || null],
            ]) +
            L.p(
              'Ninguém é avisado automaticamente quando há vaga: é preciso contactar esta pessoa à mão.'
            ),
          preheader: `${email} → ${listingTitle}`,
        }),
      }),
    ]);

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[Waitlist] Resend error:', err.message);
    return res.status(500).json({ error: 'Erro ao processar pedido. Tente novamente.' });
  }
};
