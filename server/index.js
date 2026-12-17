/**
 * This is the main server to run the production application.
 *
 * Running the server requires that `npm run build` is run so that the
 * production JS bundle can be imported.
 *
 * This server renders the requested URL in the server side for
 * performance, SEO, etc., and properly handles redirects, HTTP status
 * codes, and serving the static assets.
 *
 * When the application is loaded in a browser, the client side app
 * takes control and all the functionality such as routing is handled
 * in the client.
 */

// This enables nice stacktraces from the minified production bundle
require('source-map-support').install();

// Configure process.env with .env.* files
require('./env').configureEnv();

// Setup Sentry
// Note 1: This needs to happen before other express requires
// Note 2: this doesn't use instrument.js file but log.js
const log = require('./log');

const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const bodyParser = require('body-parser');
const enforceSsl = require('express-enforces-ssl');
const path = require('path');
const passport = require('passport');

const auth = require('./auth');
const apiRouter = require('./apiRouter');
const wellKnownRouter = require('./wellKnownRouter');
const webmanifestResourceRoute = require('./resources/webmanifest');
const robotsTxtRoute = require('./resources/robotsTxt');
const sitemapResourceRoute = require('./resources/sitemap');
const { getExtractors } = require('./importer');
const renderer = require('./renderer');
const dataLoader = require('./dataLoader');
const { generateCSPNonce, csp } = require('./csp');
const sdkUtils = require('./api-util/sdk');
const { getSDKProxy } = require('./api-util/sdkCacheProxy');

const buildPath = path.resolve(__dirname, '..', 'build');
const dev = process.env.REACT_APP_ENV === 'development';
const PORT = parseInt(process.env.PORT, 10);
const redirectSSL =
  process.env.SERVER_SHARETRIBE_REDIRECT_SSL != null
    ? process.env.SERVER_SHARETRIBE_REDIRECT_SSL
    : process.env.REACT_APP_SHARETRIBE_USING_SSL;
const REDIRECT_SSL = redirectSSL === 'true';
const TRUST_PROXY = process.env.SERVER_SHARETRIBE_TRUST_PROXY || null;
const CSP = process.env.REACT_APP_CSP;
const cspReportUrl = '/csp-report';
const cspEnabled = CSP === 'block' || CSP === 'report';

// Without these, something will break for sure
const MANDATORY_ENV_VARIABLES = [
  'REACT_APP_SHARETRIBE_SDK_CLIENT_ID',
  'SHARETRIBE_SDK_CLIENT_SECRET',
  'REACT_APP_MARKETPLACE_NAME',
  'REACT_APP_MARKETPLACE_ROOT_URL',
];
const isEmpty = value => value == null || (value.hasOwnProperty('length') && value.length === 0);
const checkEnvVariables = variables => {
  const missingEnvVariables = variables.filter(v => isEmpty(process.env?.[v]));
  if (missingEnvVariables.length > 0) {
    console.error(`Required environment variable is not set: ${missingEnvVariables.join(', ')}`);
    process.exit(9);
  }
};
checkEnvVariables(MANDATORY_ENV_VARIABLES);

const app = express();

const errorPage500 = fs.readFileSync(path.join(buildPath, '500.html'), 'utf-8');
const errorPage404 = fs.readFileSync(path.join(buildPath, '404.html'), 'utf-8');

// Filter out bot requests that scan websites for php vulnerabilities
// from paths like /asdf/index.php, //cms/wp-includes/wlwmanifest.xml, etc.
// There's no need to pass those to React app rendering as it causes unnecessary asset fetches.
// Note: you might want to do this on the edge server instead.
app.use(
  /.*(\.php|\.php7|\/wp-.*\/.*|cgi-bin.*|htdocs\.rar|htdocs\.zip|root\.7z|root\.rar|root\.zip|www\.7z|www\.rar|wwwroot\.7z)$/,
  (req, res) => {
    return res.status(404).send(errorPage404);
  }
);

// The helmet middleware sets various HTTP headers to improve security.
// See: https://www.npmjs.com/package/helmet
// Helmet 4 doesn't disable CSP by default so we need to do that explicitly.
// If csp is enabled we will add that separately.

app.use(
  helmet({
    contentSecurityPolicy: false,
    referrerPolicy: {
      policy: 'origin',
    },
  })
);

if (cspEnabled) {
  app.use(generateCSPNonce);

  // Nota: este parser está montado apenas na rota dos relatórios de CSP, e não
  // em toda a aplicação.
  //
  // Estava global, e sem `limit` — o que significa o valor por omissão do
  // body-parser, 100 KB. Como corre antes do router da API, apanhava TODOS os
  // pedidos JSON da aplicação e recusava com 413 tudo o que passasse dos 100 KB,
  // muito antes de o `limit: '30mb'` do apiRouter ter voz.
  //
  // Na prática, nenhum anunciante conseguia submeter documentos: uma fotografia
  // de um cartão de cidadão passa facilmente os 100 KB. O erro chegava ao
  // browser como HTML do Express, não como o nosso JSON, por isso o ecrã só
  // sabia dizer "não foi possível enviar".
  //
  // O limite pequeno é adequado *aqui*: um relatório de violação de CSP são
  // alguns kilobytes, e um endpoint público sem limite é um convite.
  //
  // A montagem é feita junto da rota, mais abaixo.

  // CSP can be turned on in report or block mode. In report mode, the
  // browser checks the policy and calls the report URL when the
  // policy is violated, but doesn't block any requests. In block
  // mode, the browser also blocks the requests.

  // In Helmet 4,supplying functions as directive values is not supported.
  // That's why we need to create own middleware function that calls the Helmet's middleware function
  const reportOnly = CSP === 'report';
  app.use((req, res, next) => {
    csp(cspReportUrl, reportOnly)(req, res, next);
  });
}

// Redirect HTTP to HTTPS if REDIRECT_SSL is `true`.
// This also works behind reverse proxies (load balancers) as they are for example used by Heroku.
// In such cases, however, the TRUST_PROXY parameter has to be set (see below)
//
// Read more: https://github.com/aredo/express-enforces-ssl
//
if (REDIRECT_SSL) {
  app.use(enforceSsl());
}

// Set the TRUST_PROXY when running the app behind a reverse proxy.
//
// For example, when running the app in Heroku, set TRUST_PROXY to `true`.
//
// Read more: https://expressjs.com/en/guide/behind-proxies.html
//
if (TRUST_PROXY === 'true') {
  app.enable('trust proxy');
} else if (TRUST_PROXY === 'false') {
  app.disable('trust proxy');
} else if (TRUST_PROXY !== null) {
  app.set('trust proxy', TRUST_PROXY);
}

app.use(compression());

// O service worker tem de ser servido da raiz (o seu âmbito é o da pasta de
// onde vem) e nunca de cache, senão uma versão nova demora dias a chegar.
// Estava no build mas não havia rota: o pedido caía na renderização da app e
// devolvia 404, por isso o registo falhava em todas as páginas e o botão
// "Instalar app" nunca podia funcionar.
app.get('/service-worker.js', (req, res) => {
  res.set({
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Service-Worker-Allowed': '/',
  });
  res.sendFile(path.join(buildPath, 'service-worker.js'));
});

app.use(
  '/static',
  express.static(path.join(buildPath, 'static'), {
    setHeaders: (res, path) => {
      const isMain = path.match(
        /^\/.*static\/(js|css)\/main\.[a-z0-9]+\.(css|js|css\.map|js\.map)$/g
      );
      const isChunk = path.match(
        /^\/.*static\/(js|css)\/.*\.[a-z0-9]+\.chunk\.(css|js|css\.map|js\.map)$/g
      );
      const isMapboxSDK = path.match(
        /^\/.*static\/scripts\/mapbox\/mapbox-sdk@0.16.2\/mapbox-sdk\.min\.js$/g
      );

      // As fontes levam a versão no nome (sora-latin-600-v531.woff2): uma versão
      // nova é um ficheiro novo, por isso podem ficar um ano em cache.
      const isFonte = path.match(/^\/.*static\/fonts\/.*-v\d+\.woff2$/g);

      if (isMain || isChunk || isMapboxSDK || isFonte) {
        // cache for one year
        res.setHeader('Cache-Control', 'public, max-age=31557600');
      }

      // O logótipo dos emails é mostrado fora do nosso domínio. Com o
      // `same-origin` que o helmet põe em tudo, os webmails que carregam a imagem
      // diretamente ficam sem ela. A exceção é só para este ficheiro público.
      if (path.endsWith('V1H-LOGO-WHITE.png')) {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      }
    },
  })
);
app.use(cookieParser());

/**
 * GET /healthz — sinal de vida, barato de propósito.
 *
 * Existe para quem quiser manter o serviço acordado ou vigiar se está de pé.
 * Pingar a raiz servia para o mesmo, mas cada visita à raiz é uma renderização
 * completa no servidor mais as chamadas à API da Sharetribe que a página
 * precisa. A cada 5 minutos são umas 8.600 dessas por mês, gastas a não mostrar
 * nada a ninguém.
 *
 * Aqui não há render nem chamadas a lado nenhum: responde e acaba. Fica montado
 * antes de tudo o resto para não passar por middleware que não lhe serve, e
 * responde a HEAD além de GET, que é o que a maioria dos vigilantes usa.
 */
app.get('/healthz', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).json({ ok: true, uptime: Math.round(process.uptime()) });
});
app.head('/healthz', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).end();
});

// We don't serve favicon.ico from root. PNG images are used instead for icons through link elements.
app.get('/favicon.ico', (req, res) => {
  res.status(404).send('favicon.ico not found.');
});

// robots.txt is generated by resources/robotsTxt.js
// It creates the sitemap URL with the correct marketplace URL
app.get('/robots.txt', robotsTxtRoute);

// Handle different sitemap-* resources. E.g. /sitemap-index.xml
app.get('/sitemap-:resource', sitemapResourceRoute);

// /p/about é a página de exemplo da Sharetribe ("About us", em inglês) que
// continua na Console e estava indexada pelo sitemap. A nossa é /sobre-nos.
app.get('/p/about', (req, res) => res.redirect(301, '/sobre-nos'));
// /p/tendencias era um rascunho na Console (título "Tendencias", sem conteúdo
// próprio além da grelha de anúncios). Tirado do site a pedido do Rúben; quem
// lá chegar vai para a pesquisa, que mostra os mesmos anúncios.
app.get('/p/tendencias', (req, res) => res.redirect(301, '/s'));

// Generate web app manifest
// When developing with "yarn run dev",
// you can reach the manifest from http://localhost:3500/site.webmanifest
// The corresponding <link> element is set in src/components/Page/Page.js
app.get('/site.webmanifest', webmanifestResourceRoute);

// These .well-known/* endpoints will be enabled if you are using this template as OIDC proxy
// https://www.sharetribe.com/docs/cookbook-social-logins-and-sso/setup-open-id-connect-proxy/
// We need to handle these endpoints separately so that they are accessible by Sharetribe backend
// even if you have enabled basic authentication e.g. in staging environment.
app.use('/.well-known', wellKnownRouter);

// Use basic authentication when not in dev mode. This is
// intentionally after the static middleware and /.well-known
// endpoints as those will bypass basic auth.
if (!dev) {
  const USERNAME = process.env.BASIC_AUTH_USERNAME;
  const PASSWORD = process.env.BASIC_AUTH_PASSWORD;
  const hasUsername = typeof USERNAME === 'string' && USERNAME.length > 0;
  const hasPassword = typeof PASSWORD === 'string' && PASSWORD.length > 0;

  // If BASIC_AUTH_USERNAME and BASIC_AUTH_PASSWORD have been set - let's use them
  if (hasUsername && hasPassword) {
    app.use(auth.basicAuth(USERNAME, PASSWORD));
  }
}

// Initialize Passport.js  (http://www.passportjs.org/)
// Passport is authentication middleware for Node.js
// We use passport to enable authenticating with
// a 3rd party identity provider (e.g. Facebook or Google)
app.use(passport.initialize());

// Server-side routes that do not render the application
app.use('/api', apiRouter);

const noCacheHeaders = {
  'Cache-control': 'no-cache, no-store, must-revalidate',
};

app.get('/{*splat}', async (req, res) => {
  if (req.url.startsWith('/static/')) {
    // The express.static middleware only handles static resources
    // that it finds, otherwise passes them through. However, we don't
    // want to render the app for missing static resources and can
    // just return 404 right away.
    return res.status(404).send('Static asset not found.');
  }

  if (req.url === '/_status.json') {
    return res.status(200).send({ status: 'ok' });
  }

  const context = {};

  // Until we have a better plan for caching dynamic content and we
  // make sure that no sensitive data can appear in the prefetched
  // data, let's disable response caching altogether.
  res.set(noCacheHeaders);

  // Get chunk extractors from node and web builds
  // https://loadable-components.com/docs/api-loadable-server/#chunkextractor
  const { nodeExtractor, webExtractor } = getExtractors();

  // Server-side entrypoint provides us the functions for server-side data loading and rendering
  const nodeEntrypoint = nodeExtractor.requireEntrypoint();
  const { default: renderApp, ...appInfo } = nodeEntrypoint;

  // Note: Check ttl (time-to-live) and maxBytes (10MB by default for cached data) from sdkCacheProxy.js
  // You could also define maxBytes based on free memory: const maxBytes = os.freemem() * 0.5;
  const sharetribeSDK = sdkUtils.getSdk(req, res);
  const sdk = getSDKProxy(sharetribeSDK);

  res.locals.beforeLoadDataTimestamp = Date.now();

  dataLoader
    .loadData(req.url, sdk, appInfo)
    .then(data => {
      res.locals.timestampAfterLoadData = Date.now();
      const cspNonce = cspEnabled ? res.locals.cspNonce : null;

      return renderer.render(req.url, context, data, renderApp, webExtractor, cspNonce);
    })
    .then(html => {
      res.locals.timestampAfterRender = Date.now();

      if (dev) {
        // Simple logging to inspect the SSR behavior against localhost:4000 (yarn run dev-server)
        const debugData = {
          url: req.url,
          context,
          loadDataMs: res.locals.timestampAfterLoadData - res.locals.beforeLoadDataTimestamp,
          renderingMs: res.locals.timestampAfterRender - res.locals.timestampAfterLoadData,
        };
        console.log(`\nRender info:\n${JSON.stringify(debugData, null, '  ')}`);
      }

      if (context.unauthorized) {
        // Routes component injects the context.unauthorized when the
        // user isn't logged in to view the page that requires
        // authentication.
        sdk.authInfo().then(authInfo => {
          if (authInfo && authInfo.isAnonymous === false) {
            // It looks like the user is logged in.
            // Full verification would require actual call to API
            // to refresh the access token
            res.status(200).send(html);
          } else {
            // Current token is anonymous.
            res.status(401).send(html);
          }
        });
      } else if (context.forbidden) {
        res.status(403).send(html);
      } else if (context.url) {
        // React Router injects the context.url if a redirect was rendered
        res.redirect(context.url);
      } else if (context.notfound) {
        // NotFoundPage component injects the context.notfound when a
        // 404 should be returned
        res.status(404).send(html);
      } else {
        res.send(html);
      }
    })
    .catch(e => {
      log.error(e, 'server-side-render-failed');
      res.status(500).send(errorPage500);
    });
});

// Set error handler. If Sentry is set up, all error responses
// will be logged there.
log.setupExpressErrorHandler(app);

if (cspEnabled) {
  // Dig out the value of the given CSP report key from the request body.
  const reportValue = (req, key) => {
    const report = req.body ? req.body['csp-report'] : null;
    return report && report[key] ? report[key] : key;
  };

  // Handler for CSP violation reports. O parser do corpo vive aqui, e só aqui:
  // ver a nota mais acima sobre o 413 que ele causava em toda a aplicação.
  const cspReportParser = bodyParser.json({
    type: ['json', 'application/csp-report'],
    limit: '64kb',
  });

  app.post(cspReportUrl, cspReportParser, (req, res) => {
    const effectiveDirective = reportValue(req, 'effective-directive');
    const blockedUri = reportValue(req, 'blocked-uri');
    const msg = `CSP: ${effectiveDirective} doesn't allow ${blockedUri}`;
    log.error(new Error(msg), 'csp-violation');
    res.status(204).end();
  });
}

const server = app.listen(PORT, () => {
  // Repara, uma vez por arranque, contas cuja verificação ficou mal gravada
  // (ex.: anfitriões aprovados que a purga dos ficheiros deu como "por
  // verificar"). Espera um minuto para não competir com o arranque.
  setTimeout(() => {
    try {
      const { getIntegrationSdk } = require('./api-util/sdk');
      const { ressincronizarVerificacoes } = require('./api-util/verificationList');
      const sdk = getIntegrationSdk();
      if (!sdk) return;
      ressincronizarVerificacoes(sdk)
        .then(r =>
          console.log(
            `[verificacao] ressincronizadas ${r.vistas} contas, ${r.corrigidas.length} corrigidas:`,
            JSON.stringify(r.corrigidas)
          )
        )
        .catch(e => console.error('[verificacao] ressincronizar falhou:', e?.message || e));
    } catch (e) {
      console.error('[verificacao] ressincronizar falhou:', e?.message || e);
    }
  }, 60 * 1000).unref();

  // Os títulos do painel SEO têm de estar em memória antes das primeiras visitas.
  try {
    require('./api-util/seoSettings').iniciar();
  } catch (e) {
    console.error('[seo] failed to start:', e?.message || e);
  }
  const mode = dev ? 'development' : 'production';
  console.log(`Listening to port ${PORT} in ${mode} mode`);
  if (dev) {
    console.log(`Open http://localhost:${PORT}/ and start hacking!\n`);
  }
  // Kick off the saved-search email notifier — runs hourly inside this process.
  try {
    require('./jobs/notifySavedSearchesJob').start();
  } catch (e) {
    console.error('[savedSearchNotifier] failed to start:', e?.message || e);
  }
  try {
    require('./jobs/notifyFavoritesJob').start();
  } catch (e) {
    console.error('[favoriteDigest] failed to start:', e?.message || e);
  }
  try {
    require('./jobs/notifyExtraAlertsJob').start();
  } catch (e) {
    console.error('[extraAlerts] failed to start:', e?.message || e);
  }
  try {
    require('./jobs/expireFeaturedListingsJob').start();
    require('./jobs/monthlyReportJob').start();
  } catch (e) {
    console.error('[expireFeatured] failed to start:', e?.message || e);
  }
  try {
    require('./jobs/verificationDigestJob').start();
  } catch (e) {
    console.error('[verification-digest] failed to start:', e?.message || e);
  }
  try {
    // Estava agendado apenas em apiServer.js, que o próprio ficheiro descreve
    // como servidor só de desenvolvimento. Em produção corre este ficheiro, e
    // por isso a retenção nunca era aplicada: os documentos de identidade
    // ficavam em R2 indefinidamente, que é exactamente o que o job existe para
    // impedir.
    require('./jobs/purgeVerificationDocsJob').start();
  } catch (e) {
    console.error('[purgeVerificationDocs] failed to start:', e?.message || e);
  }
  try {
    require('./jobs/commissionInvoiceJob').start();
  } catch (e) {
    console.error('[comissões] failed to start:', e?.message || e);
  }
  try {
    // Uma reserva acontecia em silêncio absoluto: nem o cliente, nem o
    // anfitrião, nem o operador ficavam a saber dela.
    require('./jobs/bookingNotifyJob').start();
  } catch (e) {
    console.error('[reserva-aviso] failed to start:', e?.message || e);
  }
  try {
    // O prazo de resposta do Centro de Resolução. Sem isto, o prazo de sete
    // dias era só uma frase na página e no email: passava, e nada acontecia.
    require('./jobs/resolutionDeadlineJob').start();
  } catch (e) {
    console.error('[resolução-prazo] failed to start:', e?.message || e);
  }
  try {
    // A pré-publicação tem de ter fim. Sem isto, publicar sem documentos
    // enchia o catálogo de espaços que nunca poderiam ser reservados — e quem
    // procura aprende depressa a desconfiar de uma plataforma assim.
    require('./jobs/preVerificacaoExpiryJob').start();
  } catch (e) {
    console.error('[pre-verificacao] failed to start:', e?.message || e);
  }
  try {
    // O outro lado da mesma moeda: antes do prazo, o empurrão. Quem souber
    // que houve gente a ver o espaço dele volta ao formulário da verificação;
    // um lembrete seco não traz ninguém de volta.
    require('./jobs/interessePreVerificacaoJob').start();
  } catch (e) {
    console.error('[interesse] failed to start:', e?.message || e);
  }
  try {
    // Quem já gere a agenda do espaço noutro sistema não a vai manter em dois
    // sítios — vai esquecer-se de um, e o esquecido é sempre este. Ler o iCal
    // dele evita a reserva em cima de uma sala ocupada, que é o erro que uma
    // plataforma de espaços não pode dar-se ao luxo de cometer.
    require('./jobs/icalSyncJob').start();
  } catch (e) {
    console.error('[ical] failed to start:', e?.message || e);
  }
});

// Graceful shutdown:
// https://expressjs.com/en/advanced/healthcheck-graceful-shutdown.html
['SIGINT', 'SIGTERM'].forEach(signal => {
  process.on(signal, () => {
    console.log('Shutting down...');
    server.close(() => {
      console.log('Server shut down.');
    });
  });
});
