/**
 * Daily digest email for "your listings got new favourites".
 *
 * Reads each user's `metadata.dailyFavoriteDigest` (populated by
 * /api/listing-like when a like passes the 24h per-fan throttle) and sends one
 * email per owner per day, then clears the digest so tomorrow starts fresh.
 *
 * Default schedule: 08:00 server time. Override with FAVORITE_DIGEST_CRON.
 * Disable in dev with DISABLE_FAVORITE_DIGEST=true.
 */

const cron = require('node-cron');
const L = require('../api-util/emailLayout');
const { Resend } = require('resend');
const { mailFrom } = require('../api-util/emailSender');
const { getIntegrationSdk } = require('../api-util/sdk');

const PER_PAGE = 100;
const ROOT_URL = process.env.REACT_APP_MARKETPLACE_ROOT_URL || 'https://venue1hub.com';

const fetchAllUsersWithDigest = async sdk => {
  const result = [];
  let page = 1;
  while (true) {
    const res = await sdk.users.query({ page, perPage: PER_PAGE });
    const items = res?.data?.data || [];
    items.forEach(u => {
      const digest = u?.attributes?.profile?.metadata?.dailyFavoriteDigest;
      if (digest?.listings && Object.keys(digest.listings).length > 0) {
        result.push(u);
      }
    });
    const meta = res?.data?.meta || {};
    if (!meta.totalPages || page >= meta.totalPages) break;
    page += 1;
  }
  return result;
};

const buildEmail = (user, digest, locale) => {
  const en = !!(locale && locale.toLowerCase().startsWith('en'));
  const nome = user?.attributes?.profile?.firstName;
  const entries = Object.entries(digest.listings || {});
  const total = entries.reduce((n, [, v]) => n + (v?.count || 0), 0);

  const itens = entries.slice(0, 10).map(([listingId, info]) => ({
    titulo: info.title || L.t(en, 'Anúncio', 'Listing'),
    url: L.urlAnuncio(listingId, info.title),
    detalhe: en
      ? `${info.count} new ${info.count === 1 ? 'favourite' : 'favourites'}`
      : `${info.count} ${info.count === 1 ? 'novo favorito' : 'novos favoritos'}`,
  }));

  const subject = en
    ? `${total} new ${total === 1 ? 'favourite' : 'favourites'} on your listings`
    : `${total} ${total === 1 ? 'novo favorito' : 'novos favoritos'} nos seus anúncios`;

  const corpo =
    L.p(L.saudacao(en, nome)) +
    L.p(
      en
        ? total === 1
          ? 'Today one person added a listing of yours to their favourites:'
          : `Today ${total} people added your listings to their favourites:`
        : total === 1
        ? 'Hoje uma pessoa adicionou um anúncio seu aos favoritos:'
        : `Hoje ${total} pessoas adicionaram os seus anúncios aos favoritos:`
    ) +
    L.listaDeLigacoes(itens) +
    L.botao(`${L.raiz()}/listings`, L.t(en, 'Ver os meus anúncios', 'View my listings')) +
    L.p(
      `<span style="font-size:13px;">${L.t(
        en,
        'Um email por dia, só quando há novidades.',
        'One email per day, only when there is something new.'
      )}</span>`
    );

  const html = L.moldura({
    en,
    titulo: L.t(en, 'Os seus anúncios receberam novos favoritos', 'Your listings got new favourites'),
    corpo,
    preheader: subject,
  });
  return { subject, html };
};

const runOnce = async () => {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn('[favoriteDigest] skipped (RESEND_API_KEY missing)');
    return { sent: 0 };
  }
  const sdk = getIntegrationSdk();
  if (!sdk) {
    console.warn('[favoriteDigest] skipped (Integration SDK not configured)');
    return { sent: 0 };
  }
  const resend = new Resend(apiKey);

  const users = await fetchAllUsersWithDigest(sdk);
  let sent = 0;
  for (const user of users) {
    const uid = user.id?.uuid;
    const email = user?.attributes?.email;
    const digest = user?.attributes?.profile?.metadata?.dailyFavoriteDigest || {};
    const locale = user?.attributes?.profile?.publicData?.locale || 'pt';

    if (!email || !digest.listings) continue;

    const { subject, html } = buildEmail(user, digest, locale);
    try {
      await resend.emails.send({
        from: mailFrom(),
        to: [email],
        subject,
        html,
      });
      sent += 1;
      console.log(`[favoriteDigest] sent → ${email}`);
    } catch (e) {
      console.error('[favoriteDigest] send failed:', e?.message || e);
      // Leave the digest untouched so tomorrow's run retries.
      continue;
    }

    try {
      // Clear the digest after a successful send so tomorrow starts at 0.
      await sdk.users.updateProfile({
        id: uid,
        metadata: { dailyFavoriteDigest: null },
      });
    } catch (e) {
      console.error('[favoriteDigest] reset digest failed:', e?.message || e);
    }
  }
  console.log(`[favoriteDigest] tick done. sent=${sent}`);
  return { sent };
};

// Default: every day at 08:00. Schedule with FAVORITE_DIGEST_CRON to override.
const start = () => {
  if (process.env.DISABLE_FAVORITE_DIGEST === 'true') {
    console.log('[favoriteDigest] disabled via env');
    return;
  }
  const expr = process.env.FAVORITE_DIGEST_CRON || '0 8 * * *';
  try {
    cron.schedule(expr, () => {
      runOnce().catch(e =>
        console.error('[favoriteDigest] tick failed:', e?.message || e)
      );
    });
    console.log(`[favoriteDigest] scheduled (cron: "${expr}")`);
  } catch (e) {
    console.error('[favoriteDigest] failed to schedule:', e?.message || e);
  }
};

module.exports = { start, runOnce, buildEmail };
