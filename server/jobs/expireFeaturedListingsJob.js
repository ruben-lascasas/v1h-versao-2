/**
 * Daily job that handles "destaque" (featured listing) lifecycle:
 *
 *   - 3 days before expiry → send a renewal-reminder email + push an in-app
 *     toast alert (kind: 'destaque-expiring-soon')
 *   - At expiry → flip publicData.featured back to 'false', send a "saiu
 *     dos destaques" email + push an in-app toast alert (kind:
 *     'destaque-expired')
 *
 * Schema written by the "Destacar Anúncio" flow:
 *   publicData.featured: 'true'
 *   publicData.featuredAt: <ISO timestamp>
 *
 * To avoid double-sending the 3-day warning every tick once we're inside
 * the warning window, we stamp the listing's publicData.destaqueWarningSent
 * with the same `featuredAt` string. When the host re-destaca, the thunk
 * (src/ducks/highlightedListings.duck.js) clears this so warnings restart
 * for the new cycle.
 *
 * In-app alerts piggy-back on the same `metadata.unseenExtraAlerts` array
 * the favourite/follow notifications use (src/ducks/extraAlerts.duck.js),
 * so they show up automatically as toasts via src/components/ExtraAlerts.
 *
 * Default schedule: 04:00 server time daily. Override via env:
 *   FEATURED_EXPIRY_CRON       (default "0 4 * * *")
 *   FEATURED_EXPIRY_DAYS       (default 30)
 *   FEATURED_EXPIRY_WARN_DAYS  (default 3)
 *   DISABLE_FEATURED_EXPIRY=true  → skip scheduling (dev convenience)
 */

const cron = require('node-cron');
const L = require('../api-util/emailLayout');
const { Resend } = require('resend');
const { enviarEmail, isEnglish, t } = require('../api-util/emailSender');
const { getIntegrationSdk } = require('../api-util/sdk');

const PER_PAGE = 100;
const DEFAULT_TTL_DAYS = 30;
const DEFAULT_WARN_DAYS = 3;
const ROOT_URL = process.env.REACT_APP_MARKETPLACE_ROOT_URL || 'https://venue1hub.com';

const getTtlMs = () => {
  const raw = process.env.FEATURED_EXPIRY_DAYS;
  const days =
    raw != null && !Number.isNaN(parseInt(raw, 10)) ? parseInt(raw, 10) : DEFAULT_TTL_DAYS;
  return days * 24 * 60 * 60 * 1000;
};
const getWarnMs = () => {
  const raw = process.env.FEATURED_EXPIRY_WARN_DAYS;
  const days =
    raw != null && !Number.isNaN(parseInt(raw, 10)) ? parseInt(raw, 10) : DEFAULT_WARN_DAYS;
  return days * 24 * 60 * 60 * 1000;
};

const fetchAllFeatured = async sdk => {
  const all = [];
  let page = 1;
  while (true) {
    const res = await sdk.listings.query({
      pub_featured: true,
      page,
      perPage: PER_PAGE,
      include: ['author'],
      'fields.listing': ['title', 'publicData'],
    });
    const items = res?.data?.data || [];
    all.push(...items);
    const meta = res?.data?.meta || {};
    if (!meta.totalPages || page >= meta.totalPages) break;
    page += 1;
  }
  return all;
};

// Fetch user (with profile + email) from the Integration SDK.
const fetchUser = async (sdk, userId) => {
  try {
    const res = await sdk.users.show({ id: userId });
    return res?.data?.data || null;
  } catch (e) {
    console.error(`[expireFeatured] users.show failed for ${userId}:`, e?.message || e);
    return null;
  }
};

// Push one in-app toast alert onto `metadata.unseenExtraAlerts`. Mirrors the
// shape produced by notifyExtraAlertsJob so the existing client component
// renders them with zero extra wiring.
const pushAlert = async (sdk, user, alert) => {
  if (!user || !alert) return;
  const uid = user.id?.uuid;
  const existing = user?.attributes?.profile?.metadata?.unseenExtraAlerts || [];
  // De-dup: avoid stacking the same kind for the same listing if the job
  // re-runs before the user dismisses the previous one.
  const filtered = existing.filter(
    a => !(a?.kind === alert.kind && a?.listingId === alert.listingId)
  );
  const next = [...filtered, alert];
  try {
    await sdk.users.updateProfile({ id: uid, metadata: { unseenExtraAlerts: next } });
  } catch (e) {
    console.error(`[expireFeatured] updateProfile failed for ${uid}:`, e?.message || e);
  }
};

const buildExpiredEmail = ({ firstName, listingTitle, en }) => {
  const titulo = String(listingTitle || t(en, 'o seu anúncio', 'your listing'));
  const renewUrl = `${ROOT_URL.replace(/\/$/, '')}/destacar-anuncio`;
  const subject = t(
    en,
    `O destaque de "${titulo}" terminou`,
    `The feature on "${titulo}" has ended`
  );
  const html = L.moldura({
    en,
    titulo: t(en, 'O seu destaque terminou', 'Your feature has ended'),
    preheader: subject,
    corpo:
      L.p(L.saudacao(en, firstName)) +
      L.p(
        t(
          en,
          `O destaque do anúncio <strong>${L.escapeHtml(titulo)}</strong> terminou hoje, ao fim dos 30 dias. Deixa de aparecer na secção de destaques da página principal, mas continua publicado e disponível para reservas.`,
          `The feature on <strong>${L.escapeHtml(titulo)}</strong> ended today, after 30 days. It no longer appears in the featured section on the home page, but it stays published and open for bookings.`
        )
      ) +
      L.p(
        t(
          en,
          'Se quiser voltar a destacá-lo, pode fazê-lo a qualquer altura:',
          'You can feature it again whenever you like:'
        )
      ) +
      L.botao(renewUrl, t(en, 'Voltar a destacar', 'Feature again')) +
      L.p(
        `<span style="font-size:13px;">${t(
          en,
          'Recebe este email porque tem um anúncio publicado na Venue1Hub.',
          "You're receiving this because you have a listing published on Venue1Hub."
        )}</span>`
      ),
  });
  return { subject, html };
};

const buildExpiringSoonEmail = ({ firstName, listingTitle, daysLeft, en }) => {
  const titulo = String(listingTitle || t(en, 'o seu anúncio', 'your listing'));
  const renewUrl = `${ROOT_URL.replace(/\/$/, '')}/destacar-anuncio`;
  const dayWord = t(en, daysLeft === 1 ? 'dia' : 'dias', daysLeft === 1 ? 'day' : 'days');
  const subject = t(
    en,
    `O destaque de "${titulo}" termina em ${daysLeft} ${dayWord}`,
    `The feature on "${titulo}" ends in ${daysLeft} ${dayWord}`
  );
  const html = L.moldura({
    en,
    titulo: t(en, 'O seu destaque está quase a terminar', 'Your feature is about to end'),
    preheader: subject,
    corpo:
      L.p(L.saudacao(en, firstName)) +
      L.p(
        t(
          en,
          `Faltam <strong>${daysLeft} ${dayWord}</strong> para terminar o destaque do anúncio <strong>${L.escapeHtml(titulo)}</strong>. Depois disso deixa de aparecer na secção de destaques da página principal.`,
          `The feature on <strong>${L.escapeHtml(titulo)}</strong> ends in <strong>${daysLeft} ${dayWord}</strong>. After that it stops appearing in the featured section on the home page.`
        )
      ) +
      L.p(
        t(
          en,
          'Para continuar em destaque, pode renová-lo agora (demora menos de um minuto):',
          'To stay featured you can renew it now (it takes less than a minute):'
        )
      ) +
      L.botao(renewUrl, t(en, 'Renovar destaque', 'Renew feature')) +
      L.p(
        `<span style="font-size:13px;">${t(
          en,
          'Recebe este email porque tem um anúncio em destaque na Venue1Hub.',
          "You're receiving this because you have a featured listing on Venue1Hub."
        )}</span>`
      ),
  });
  return { subject, html };
};

// `enviarEmail` lê a resposta do Resend: o SDK recusa sem lançar exceção, e
// sem isto um envio recusado ficava registado como feito.
const sendEmail = async ({ resend, to, subject, html, tag }) => {
  const ok = await enviarEmail(resend, { para: to, subject, html, contexto: `[expireFeatured] ${tag}` });
  if (ok) console.log(`[expireFeatured] ${tag} sent → ${to}`);
  return ok;
};

const runOnce = async ({ dryRun = false } = {}) => {
  const sdk = getIntegrationSdk();
  if (!sdk) {
    console.warn('[expireFeatured] skipped (Integration SDK not configured)');
    return { expired: 0, warned: 0, kept: 0, skipped: 0 };
  }

  const apiKey = process.env.RESEND_API_KEY;
  const resend = apiKey ? new Resend(apiKey) : null;
  if (!resend) {
    console.warn('[expireFeatured] RESEND_API_KEY missing — emails will not be sent');
  }

  const ttlMs = getTtlMs();
  const warnMs = getWarnMs();
  const cutoffMs = Date.now() - ttlMs;
  const warnCutoffMs = Date.now() - (ttlMs - warnMs);
  console.log(
    `[expireFeatured] tick start — TTL=${ttlMs / (24 * 60 * 60 * 1000)}d, ` +
      `warn ${warnMs / (24 * 60 * 60 * 1000)}d before, ` +
      `expiry cutoff=${new Date(cutoffMs).toISOString()}${dryRun ? ' (dry-run)' : ''}`
  );

  let listings;
  try {
    listings = await fetchAllFeatured(sdk);
  } catch (e) {
    console.error('[expireFeatured] query failed:', e?.message || e);
    return { expired: 0, warned: 0, kept: 0, skipped: 0 };
  }

  let expired = 0;
  let warned = 0;
  let kept = 0;
  let skipped = 0;

  for (const listing of listings) {
    const id = listing?.id?.uuid;
    const title = listing?.attributes?.title || '(sem título)';
    const publicData = listing?.attributes?.publicData || {};
    const featuredAt = publicData.featuredAt;
    const authorId =
      listing?.relationships?.author?.data?.id?.uuid ||
      listing?.author?.id?.uuid ||
      null;

    if (!featuredAt) {
      skipped += 1;
      console.log(`  ${id}  ${title}  → no featuredAt, skipped`);
      continue;
    }

    const featuredAtMs = Date.parse(featuredAt);
    if (Number.isNaN(featuredAtMs)) {
      skipped += 1;
      console.log(`  ${id}  ${title}  → invalid featuredAt, skipped`);
      continue;
    }

    // 1) Expired — flip featured to 'false' and notify.
    if (featuredAtMs <= cutoffMs) {
      if (dryRun) {
        console.log(`  ${id}  ${title}  → would EXPIRE (featuredAt=${featuredAt})`);
        expired += 1;
        continue;
      }
      try {
        await sdk.listings.update({
          id,
          publicData: { featured: 'false', destaqueWarningSent: null },
        });
      } catch (e) {
        console.error(`  ${id}  ${title}  FAILED to expire:`, e?.message || e);
        continue;
      }

      const user = authorId ? await fetchUser(sdk, authorId) : null;
      const email = user?.attributes?.email;
      const firstName = user?.attributes?.profile?.firstName;

      if (resend && email) {
        const { subject, html } = buildExpiredEmail({
          firstName,
          listingTitle: title,
          listingId: id,
          en: isEnglish(user),
        });
        await sendEmail({ resend, to: email, subject, html, tag: 'expired' });
      }

      if (user) {
        await pushAlert(sdk, user, {
          id: `destaque-expired-${id}-${Date.now()}`,
          kind: 'destaque-expired',
          listingId: id,
          listingTitle: title,
          createdAt: new Date().toISOString(),
        });
      }

      expired += 1;
      console.log(`  ${id}  ${title}  → expired (featuredAt=${featuredAt})`);
      continue;
    }

    // 2) Approaching expiry (within warnMs of the cutoff) — send warning
    //    once per destaque cycle. We mark publicData.destaqueWarningSent with
    //    the current featuredAt so re-destacando (new featuredAt) re-arms it.
    if (featuredAtMs <= warnCutoffMs) {
      if (publicData.destaqueWarningSent === featuredAt) {
        kept += 1;
        continue; // already warned for this destaque cycle
      }

      const daysLeft = Math.max(
        1,
        Math.ceil((featuredAtMs + ttlMs - Date.now()) / (24 * 60 * 60 * 1000))
      );

      if (dryRun) {
        console.log(
          `  ${id}  ${title}  → would WARN (featuredAt=${featuredAt}, daysLeft=${daysLeft})`
        );
        warned += 1;
        continue;
      }

      const user = authorId ? await fetchUser(sdk, authorId) : null;
      const email = user?.attributes?.email;
      const firstName = user?.attributes?.profile?.firstName;

      if (resend && email) {
        const { subject, html } = buildExpiringSoonEmail({
          firstName,
          listingTitle: title,
          daysLeft,
          en: isEnglish(user),
        });
        await sendEmail({ resend, to: email, subject, html, tag: 'expiring-soon' });
      }

      if (user) {
        await pushAlert(sdk, user, {
          id: `destaque-warn-${id}-${Date.now()}`,
          kind: 'destaque-expiring-soon',
          listingId: id,
          listingTitle: title,
          daysLeft,
          createdAt: new Date().toISOString(),
        });
      }

      try {
        await sdk.listings.update({
          id,
          publicData: { destaqueWarningSent: featuredAt },
        });
      } catch (e) {
        console.error(
          `  ${id}  ${title}  FAILED to mark destaqueWarningSent:`,
          e?.message || e
        );
      }

      warned += 1;
      console.log(`  ${id}  ${title}  → warned (${daysLeft}d left)`);
      continue;
    }

    kept += 1;
  }

  console.log(
    `[expireFeatured] tick done. expired=${expired} warned=${warned} kept=${kept} skipped=${skipped} (total=${listings.length})`
  );
  return { expired, warned, kept, skipped };
};

const start = () => {
  if (process.env.DISABLE_FEATURED_EXPIRY === 'true') {
    console.log('[expireFeatured] disabled via env');
    return;
  }
  const expr = process.env.FEATURED_EXPIRY_CRON || '0 4 * * *';
  try {
    cron.schedule(expr, () => {
      runOnce().catch(e =>
        console.error('[expireFeatured] tick failed:', e?.message || e)
      );
    });
    console.log(`[expireFeatured] scheduled (cron: "${expr}")`);
  } catch (e) {
    console.error('[expireFeatured] failed to schedule:', e?.message || e);
  }
};

module.exports = { start, runOnce, buildExpiredEmail, buildExpiringSoonEmail };
