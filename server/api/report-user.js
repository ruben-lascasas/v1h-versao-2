const { Resend } = require('resend');
const { mailFrom, adminEmail } = require('../api-util/emailSender');
const { paraEquipa, paraDenunciante } = require('../api-util/denunciaEmails');
const { getSdk, getIntegrationSdk } = require('../api-util/sdk');

/**
 * POST /api/report-user
 * Sends a user-report email via Resend and enforces server-side rate limits
 * stored in `metadata.reportHistory` (operator-only, tamper-proof).
 *
 * Limits applied per reporter (logged-in user):
 *   - Max 5 reports per rolling 24h
 *   - Max 1 report per same target per 30 days
 *   - 60-second cooldown between any two reports
 *
 * Required env vars:
 *   RESEND_API_KEY                          — Resend email API key
 *   SHARETRIBE_INTEGRATION_CLIENT_ID        — operator credentials
 *   SHARETRIBE_INTEGRATION_CLIENT_SECRET
 * Optional:
 *   REPORTS_TO_EMAIL  opcional; sem ele usa CONTACT_RECIPIENT
 */

const LIMITS = {
  perDay: 5,
  perTargetDays: 30,
  cooldownSeconds: 60,
};

const DAY_MS = 24 * 60 * 60 * 1000;

const errorPayload = (codeKey, intl, extras = {}) => {
  const messages = {
    NEED_AUTH: {
      pt: 'Tem de iniciar sessão para denunciar.',
      en: 'You must be signed in to report a user.',
    },
    DAILY_LIMIT: {
      pt: `Já atingiu o limite diário de ${LIMITS.perDay} denúncias. Tente novamente amanhã.`,
      en: `You've reached the daily limit of ${LIMITS.perDay} reports. Try again tomorrow.`,
    },
    SAME_TARGET: {
      pt: `Já denunciou este utilizador nos últimos ${LIMITS.perTargetDays} dias.`,
      en: `You've already reported this user within the past ${LIMITS.perTargetDays} days.`,
    },
    COOLDOWN: {
      pt: `Aguarde ${extras.wait}s antes de fazer outra denúncia.`,
      en: `Wait ${extras.wait}s before submitting another report.`,
    },
    BACKEND_DOWN: {
      pt: 'Sistema de denúncias temporariamente indisponível.',
      en: 'Reports system temporarily unavailable.',
    },
  };
  const lang = intl === 'en' ? 'en' : 'pt';
  return { code: codeKey, error: messages[codeKey][lang] };
};

module.exports = async (req, res) => {
  const {
    userName = '',
    userId = '',
    userUrl = '',
    reasonKey = '',
    reasonLabel = '',
    description = '',
    reporterEmail = '',
    attachments = [],
    locale = 'pt',
  } = req.body || {};

  if (!reasonKey || !reporterEmail) {
    return res.status(400).json({ error: 'Por favor preencha os campos obrigatórios.' });
  }

  // ─── 1. Authenticate the reporter ──────────────────────────────────────
  const sdk = getSdk(req, res);
  let reporterId;
  try {
    const me = await sdk.currentUser.show();
    reporterId = me?.data?.data?.id?.uuid;
    if (!reporterId) throw new Error('no-current-user');
  } catch (_) {
    return res.status(401).json(errorPayload('NEED_AUTH', locale));
  }

  // ─── 2. Rate-limit check via Integration SDK ───────────────────────────
  const integrationSdk = getIntegrationSdk();
  if (!integrationSdk) {
    // Without operator creds we can't read/write metadata securely.
    // Fail closed so reports aren't accepted without rate limiting.
    return res.status(503).json(errorPayload('BACKEND_DOWN', locale));
  }

  let history = [];
  try {
    const userRes = await integrationSdk.users.show({ id: reporterId });
    const meta = userRes?.data?.data?.attributes?.profile?.metadata || {};
    history = Array.isArray(meta.reportHistory) ? meta.reportHistory : [];
  } catch (e) {
    console.error('[ReportUser] users.show failed:', e?.message || e);
    history = [];
  }

  const now = Date.now();
  const recentReports = history.filter(r => r && now - r.at < DAY_MS);
  if (recentReports.length >= LIMITS.perDay) {
    return res.status(429).json(errorPayload('DAILY_LIMIT', locale));
  }

  const sameTargetReports = history.filter(
    r => r && r.targetId === userId && now - r.at < LIMITS.perTargetDays * DAY_MS
  );
  if (sameTargetReports.length > 0) {
    return res.status(429).json(errorPayload('SAME_TARGET', locale));
  }

  const lastReport = history.length > 0 ? history.reduce((a, b) => (a.at > b.at ? a : b)) : null;
  if (lastReport && now - lastReport.at < LIMITS.cooldownSeconds * 1000) {
    const wait = Math.ceil((LIMITS.cooldownSeconds * 1000 - (now - lastReport.at)) / 1000);
    return res.status(429).json(errorPayload('COOLDOWN', locale, { wait }));
  }

  // ─── 3. Persist the new entry (operator-only metadata) ─────────────────
  // Prune entries older than the longest window we care about so the array
  // doesn't grow unbounded.
  const pruneCutoff = now - LIMITS.perTargetDays * DAY_MS;
  const newEntry = { targetId: userId, at: now, reason: reasonKey };
  const updatedHistory = [...history.filter(r => r && r.at > pruneCutoff), newEntry];

  try {
    await integrationSdk.users.updateProfile({
      id: reporterId,
      metadata: { reportHistory: updatedHistory },
    });
  } catch (e) {
    console.error('[ReportUser] updateProfile failed:', e?.message || e);
    // Continue — we'd rather send the email than block on a metadata write.
  }

  // ─── 4. Send the report email ──────────────────────────────────────────
  const apiKey = process.env.RESEND_API_KEY;
  const recipient = process.env.REPORTS_TO_EMAIL || adminEmail();

  if (!apiKey) {
    console.log('[ReportUser] New report (RESEND_API_KEY not configured):');
    console.log(`  User: ${userName} (${userId})`);
    console.log(`  Reason: ${reasonLabel || reasonKey}`);
    console.log(`  Reporter: ${reporterEmail} (${reporterId})`);
    return res.status(200).json({ success: true });
  }

  try {
    const resend = new Resend(apiKey);


    const safeAttachments = Array.isArray(attachments)
      ? attachments
          .slice(0, 5)
          .map(a => {
            if (!a?.filename || !a?.base64) return null;
            const base64 = a.base64.includes(',') ? a.base64.split(',')[1] : a.base64;
            return { filename: a.filename, content: base64 };
          })
          .filter(Boolean)
      : [];

    const motivo = reasonLabel || reasonKey;
    const equipa = paraEquipa({
      tipo: 'utilizador',
      alvo: userName,
      alvoId: userId,
      alvoUrl: userUrl,
      motivo,
      descricao: description,
      denuncianteEmail: reporterEmail,
      denuncianteId: reporterId,
    });
    const envio = await resend.emails.send({
      from: mailFrom('Denúncias'),
      reply_to: reporterEmail,
      to: [recipient],
      subject: equipa.subject,
      attachments: safeAttachments,
      html: equipa.html,
    });
    // O Resend recusa sem lançar exceção. Sem isto, quem denunciava via
    // "enviado" e a equipa nunca recebia nada.
    if (envio?.error) {
      console.error('[ReportUser] o Resend recusou a denúncia:', envio.error.message || envio.error);
      return res.status(500).json({ error: 'Erro ao enviar a denúncia. Tente novamente.' });
    }

    // Confirmação para quem denunciou. Se falhar, a equipa já tem a denúncia.
    const isEN = (locale || 'pt').toLowerCase().startsWith('en');
    const confirmacao = paraDenunciante({
      en: isEN,
      tipo: 'utilizador',
      alvo: userName,
      motivo,
      descricao: description,
    });
    try {
      await resend.emails.send({
        from: mailFrom(),
        reply_to: recipient,
        to: [reporterEmail],
        subject: confirmacao.subject,
        html: confirmacao.html,
      });
    } catch (err) {
      console.error('[ReportUser] Reporter confirmation email failed:', err?.message || err);
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[ReportUser] Resend error:', err.message);
    return res.status(500).json({ error: 'Erro ao enviar a denúncia. Tente novamente.' });
  }
};
