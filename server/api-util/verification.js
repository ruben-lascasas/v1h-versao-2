/**
 * Anunciante document verification — shared definitions and state helpers.
 *
 * This module is the single source of truth for which documents are required.
 * The client never hardcodes the list: it asks GET /api/verification and
 * renders whatever comes back, so changing REQUIRED_DOCS below is enough to
 * change the flow end to end.
 *
 * Where the data lives, and why:
 *
 *   privateData.verification  — the file keys and the per-document review
 *     state. Readable only by the user themselves and through the Integration
 *     API. Identity documents must never be anywhere else.
 *
 *   metadata.verificationStatus — the overall status only. User metadata is
 *     PUBLIC in Sharetribe, so it can carry a "verified host" flag later, but
 *     never a reference to a document.
 *
 * The gate itself is the postListings permission rather than the account-wide
 * pending-approval state: an anunciante waiting on review can still browse,
 * message and book as a customer. They just cannot publish.
 */

const { getIntegrationSdk } = require('./sdk');
const { podePublicar } = require('./hostDeclaration');

const ANUNCIANTE_USER_TYPE = 'anunciante';

/**
 * Which user types must verify. Configurable because the Console user type ids
 * can change, and because legacy accounts can carry ids that no longer exist
 * there — a hardcoded string silently exempts them instead of failing loudly.
 *
 * VERIFICATION_USER_TYPES=anunciante,prestador_de_servicos
 */
const verificationUserTypes = () => {
  const raw = (process.env.VERIFICATION_USER_TYPES || ANUNCIANTE_USER_TYPE).trim();
  return raw
    .split(',')
    .map(t => t.trim())
    .filter(Boolean);
};

/**
 * User types that may publish without verifying.
 *
 * This exists because of a trap in Console's "Restrict posting rights": once
 * it is on, every NEW user starts with postListings denied — including types
 * this flow never touches. A prestador de serviços would be blocked forever,
 * with no documents to submit that could unblock them.
 *
 * Os tipos aqui listados recebem a permissão; os que não estiverem na lista
 * passam a negados. Um visitante fica sem poder publicar, que é o correcto para
 * uma conta que não é para anunciar nada.
 *
 * CUIDADO com o valor "*": quer dizer "todos os tipos que não têm de
 * verificar", o que inclui o visitante e deixa qualquer conta publicar. Esteve
 * assim por engano e foi exactamente como um visitante conseguiu abrir o
 * formulário de criar anúncio. Use a lista explícita.
 *
 * POSTING_ALLOWED_USER_TYPES=prestador_de_servicos
 */
const postingAllowedUserTypes = () => {
  const raw = (process.env.POSTING_ALLOWED_USER_TYPES || 'prestador_de_servicos').trim();
  return raw
    .split(',')
    .map(t => t.trim())
    .filter(Boolean);
};

// Marker stored in privateData so the grant below runs once per account
// instead of on every page load.
const EXEMPT_MARKER = 'isento';

const STATUS = {
  MISSING: 'em_falta',
  PENDING: 'pendente',
  APPROVED: 'aprovado',
  REJECTED: 'recusado',
};

// Overall account status, mirrored into public metadata.
const ACCOUNT_STATUS = {
  NOT_STARTED: 'nao_iniciado',
  PENDING: 'pendente',
  APPROVED: 'aprovado',
  REJECTED: 'recusado',
};

/**
 * The documents an anunciante must submit. Order here is the order shown.
 * `optionalIf` lets a document be waived — currently the company registration
 * only applies to businesses.
 *
 * Esta lista está também escrita por palavras nas Perguntas Frequentes
 * (src/containers/ComoFuncionaPage/FAQContent.js, "Que documentos tenho de
 * enviar para poder publicar?"). Não se importa de lá porque isso levaria
 * código de servidor para dentro do pacote do browser. Quem acrescentar,
 * tirar ou mudar um documento aqui tem de o fazer também lá — caso contrário
 * prometemos uma coisa e exigimos outra.
 */
const REQUIRED_DOCS = [
  {
    key: 'identificacao',
    label: 'Documento de identificação',
    labelEN: 'Identity document',
    hint:
      'Cartão de cidadão, passaporte ou título de residência. Frente e verso legíveis. Empresas: em alternativa, Certidão Permanente.',
    hintEN:
      'ID card, passport or residence permit. Both sides, clearly legible. Companies: company registration certificate (Certidão Permanente) instead.',
  },
  {
    key: 'morada_anunciante',
    label: 'Comprovativo de morada do anunciante',
    labelEN: "Proof of the host's home address",
    hint: 'Morada de residência de quem publica o anúncio. Fatura de água, luz ou telecomunicações emitida nos últimos 6 meses.',
    hintEN:
      'Home address of the person publishing the listing. Utility bill issued within the last 6 months.',
  },
  {
    key: 'morada_espaco',
    label: 'Comprovativo de morada do espaço',
    labelEN: "Proof of the venue's address",
    hint: 'Documento que confirme a morada do espaço anunciado, emitido nos últimos 6 meses.',
    hintEN: "Document confirming the advertised venue's address, issued within the last 6 months.",
  },
  {
    key: 'titularidade',
    label: 'Comprovativo de titularidade do espaço',
    labelEN: 'Proof of venue ownership',
    hint:
      'Caderneta predial, contrato de arrendamento ou autorização escrita do proprietário. Vários espaços: em alternativa, um único Contrato de Autorização de Gestão dos Espaços.',
    hintEN:
      'Property record, lease agreement or written authorisation from the owner. Several venues: a single venue management authorisation agreement (Contrato de Autorização de Gestão dos Espaços) instead.',
  },
];

const DOC_KEYS = REQUIRED_DOCS.map(d => d.key);

const ACCEPTED_MIME = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 8 * 1024 * 1024;

const EXTENSION_BY_MIME = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * What the upload endpoint will actually accept, in a shape the browser and the
 * page copy can both use. Derived from the two constants above rather than
 * restated, so the limits shown to the anunciante cannot drift away from the
 * ones enforced on POST. `accept` is the MIME list itself, which also covers
 * .jpeg without having to list both spellings.
 */
const UPLOAD_LIMITS = {
  accept: ACCEPTED_MIME.join(','),
  formats: ACCEPTED_MIME.map(m => EXTENSION_BY_MIME[m].toUpperCase()),
  maxBytes: MAX_BYTES,
  maxMb: Math.round(MAX_BYTES / (1024 * 1024)),
};

const isAnunciante = user =>
  verificationUserTypes().includes(user?.attributes?.profile?.publicData?.userType);

/**
 * Normalise whatever is stored into a full per-document map, so callers never
 * have to deal with a half-filled object.
 *
 * @param {Object} verification raw privateData.verification
 * @returns {Object} { [docKey]: { status, ... } } covering every required doc
 */
const readDocs = verification => {
  const stored = verification?.docs || {};
  return DOC_KEYS.reduce((acc, key) => {
    const doc = stored[key];
    acc[key] = doc?.key
      ? { ...doc, status: doc.status || STATUS.PENDING }
      : decisaoSobrevivente(doc)
      ? { ...doc }
      : { status: STATUS.MISSING };
    return acc;
  }, {});
};

/**
 * UM DOCUMENTO APROVADO CONTINUA APROVADO DEPOIS DE O FICHEIRO SER APAGADO
 *
 * A retenção (jobs/purgeVerificationDocsJob.js) apaga o ficheiro e a `key`
 * aos 90 dias e guarda de propósito a decisão: estado, data e quem decidiu.
 * Este leitor só reconhecia documentos com `key`, por isso a partir da
 * primeira purga (12/11/2026) cada anfitrião aprovado passava a "por enviar"
 * na sincronização seguinte — perdia `podeReceberReservas`, os anúncios
 * deixavam de receber reservas e entravam na contagem para fecho.
 *
 * Sobrevivem à purga as decisões: aprovado (a conta continua verificada) e
 * recusado (a pessoa continua a ver o motivo e pode enviar outro). Um
 * documento que nunca chegou a ser revisto e foi purgado por abandono volta a
 * "por enviar", que é o que ele é.
 */
const decisaoSobrevivente = doc =>
  !!doc?.purgedAt && [STATUS.APPROVED, STATUS.REJECTED].includes(doc.status);

/**
 * Overall status derived from the individual documents. Rejected wins over
 * missing: the user needs to see there is something to fix, not just something
 * to add.
 *
 * @param {Object} docs output of readDocs
 * @returns {string} one of ACCOUNT_STATUS
 */
const accountStatusFrom = docs => {
  const values = DOC_KEYS.map(k => docs[k]?.status);
  if (values.every(s => s === STATUS.APPROVED)) return ACCOUNT_STATUS.APPROVED;
  if (values.some(s => s === STATUS.REJECTED)) return ACCOUNT_STATUS.REJECTED;
  if (values.every(s => s === STATUS.MISSING)) return ACCOUNT_STATUS.NOT_STARTED;
  return ACCOUNT_STATUS.PENDING;
};

/**
 * Bring the user's postListings permission and public status flag in line with
 * their documents. Called after every change, and also whenever the status is
 * read — that makes it self-healing for accounts that existed before this
 * feature, without needing a migration.
 *
 * `appliedStatus` is what we last wrote (kept in privateData). When it already
 * matches, both API calls are skipped, so polling the status from the client
 * costs nothing.
 *
 * @param {string} userId
 * @param {Object} docs output of readDocs
 * @param {string} [appliedStatus] status last synced for this user
 * @returns {Promise<{status: string, changed: boolean}>}
 */
const syncPermissions = async (userId, docs, appliedStatus = null, user = null) => {
  const status = accountStatusFrom(docs);

  /**
   * O PORTÃO MUDOU DE SÍTIO: DE "PUBLICAR" PARA "RECEBER".
   *
   * Até aqui, sem documentos aprovados e sem a parte jurídica feita, não se
   * publicava nada. Era uma barreira à entrada no lado errado do mercado: o
   * que falta a esta plataforma são espaços, e quem tem um espaço desiste de
   * um formulário que lhe pede documentos digitalizados antes de lhe mostrar
   * seja o que for.
   *
   * Agora qualquer anunciante pode publicar. O que a verificação passa a
   * decidir não é se o anúncio existe — é se ele pode **receber**: reservas e
   * contactos. Um anúncio por verificar é visível, pode ser visto e guardado
   * nos favoritos, e é isso que dá ao anfitrião a razão para concluir o
   * processo.
   *
   * O QUE ISTO NÃO DISPENSA
   *
   * `podeReceberReservas` é a única fonte de verdade desta regra, e vive nos
   * metadados públicos da conta de propósito: assim o servidor pode confiar
   * nela para recusar uma reserva, e os anúncios todos de um anfitrião passam
   * a reservar-se no mesmo instante em que ele é aprovado — sem migrar nada.
   *
   * Esconder o botão de reservar no ecrã não é o portão. O portão está em
   * server/api/initiate-privileged.js, que recusa a transação. Quem mexer
   * aqui tem de olhar para lá.
   */
  const juridicoOk = user ? podePublicar(user) : true;
  const verificado = status === ACCOUNT_STATUS.APPROVED && juridicoOk;
  const permitir = true;

  // A marca inclui a parte jurídica, senão uma declaração acabada de fazer não
  // desbloqueava nada: o estado dos documentos não tinha mudado e saía-se aqui.
  // O sufixo muda com a regra: sem ele, as contas que já existem ficariam com
  // a marca antiga a bater certo e nunca receberiam `podeReceberReservas`.
  const marca = `${status}:${juridicoOk ? 'juridico-ok' : 'juridico-em-falta'}:pre-publicacao`;
  if (appliedStatus === marca) {
    return { status, changed: false, permitir, verificado };
  }

  const sdk = getIntegrationSdk();
  if (!sdk) throw new Error('integration-sdk-not-configured');

  await sdk.users.updateProfile({
    id: userId,
    metadata: { verificationStatus: status, podeReceberReservas: verificado },
  });
  await sdk.users.updatePermissions({ id: userId, postListings: 'permission/allow' });

  return { status, changed: true, permitir, verificado, marca };
};

/**
 * Marcador escrito para um tipo que não pode publicar, para a negação não ser
 * reescrita a cada carregamento de página.
 */
const DENIED_MARKER = 'sem-publicacao';

/**
 * O tipo de conta pode publicar anúncios?
 *
 * Os tipos que verificam (anunciante) não passam por aqui: quem lhes decide a
 * permissão é o fluxo de verificação, conforme o estado dos documentos.
 */
const mayPostListings = userType => {
  const allowed = postingAllowedUserTypes();
  return allowed.includes('*')
    ? !verificationUserTypes().includes(userType)
    : allowed.includes(userType);
};

/**
 * Põe a permissão de publicar de acordo com o tipo de conta.
 *
 * Antes isto só concedia. Um visitante nunca via a sua permissão escrita, e
 * como a Sharetribe dá "allow" por omissão, passava na verificação do
 * EditListingPage e abria o formulário de criar anúncio — que é precisamente o
 * que não devia. Agora nega também.
 *
 * Idempotente pelo marcador em privateData: custa uma chamada à API por conta,
 * não uma por carregamento de página.
 *
 * @param {string} userId
 * @param {string} userType
 * @param {string} [appliedStatus] marcador escrito da última vez
 * @returns {Promise<string|null>} o marcador novo, ou null se nada mudou
 */
const syncPostingPermission = async (userId, userType, appliedStatus = null) => {
  const allowed = mayPostListings(userType);
  const marker = allowed ? EXEMPT_MARKER : DENIED_MARKER;
  if (appliedStatus === marker) return null;

  const sdk = getIntegrationSdk();
  if (!sdk) throw new Error('integration-sdk-not-configured');

  await sdk.users.updatePermissions({
    id: userId,
    postListings: allowed ? 'permission/allow' : 'permission/deny',
  });
  return marker;
};

/**
 * Build the object key for a document. Includes a timestamp so a re-upload
 * never silently overwrites the file a reviewer is looking at.
 */
const buildObjectKey = (userId, docKey, mime) =>
  `verificacoes/${userId}/${docKey}-${Date.now()}.${EXTENSION_BY_MIME[mime] || 'bin'}`;

/**
 * Shape sent to the client. Deliberately omits the R2 object key — the browser
 * has no use for it and it should not travel further than it must.
 */
const publicShape = docs =>
  REQUIRED_DOCS.map(def => {
    const doc = docs[def.key] || { status: STATUS.MISSING };
    return {
      key: def.key,
      label: def.label,
      labelEN: def.labelEN,
      hint: def.hint,
      hintEN: def.hintEN,
      status: doc.status,
      reason: doc.reason || null,
      filename: doc.filename || null,
      uploadedAt: doc.uploadedAt || null,
      reviewedAt: doc.reviewedAt || null,
    };
  });

/**
 * Este anfitrião pode receber reservas e contactos?
 *
 * PORQUE É QUE ISTO NÃO É SÓ LER UM CAMPO
 *
 * A resposta normal está em `metadata.podeReceberReservas`, escrita pelo
 * `syncPermissions`. Mas há um instante em que ela ainda não existe: a conta
 * acabou de ser criada e nunca passou por uma sincronização.
 *
 * Nesse caso não se pode adivinhar em nenhuma das direções. Assumir "sim"
 * abria uma janela em que um anfitrião por verificar recebia reservas — que é
 * exatamente o que esta regra existe para impedir. Assumir "não" partia os
 * anúncios que já estão publicados e a funcionar, cujos donos foram
 * verificados ao abrigo da regra antiga e nunca tiveram esta marca escrita.
 *
 * Por isso, quando a marca falta, vai-se à fonte: documentos e parte jurídica.
 * Custa duas chamadas à API, acontece uma vez por conta, e devolve a verdade
 * em vez de um palpite.
 *
 * @param {string} authorId
 * @param {Object} [metadata] metadados públicos do autor, se já os tivermos
 * @returns {Promise<boolean>}
 */
const anfitriaoPodeReceber = async (authorId, metadata = null) => {
  const marca = metadata?.podeReceberReservas;
  if (typeof marca === 'boolean') {
    return marca;
  }

  const sdk = getIntegrationSdk();
  if (!sdk) {
    // Sem Integration SDK não há como confirmar. Recusar aqui deixaria a
    // plataforma sem reservas por um problema de configuração nosso; o portão
    // volta a fechar-se assim que o SDK estiver de pé.
    console.error('[pre-publicacao] sem Integration SDK — nao foi possivel confirmar o anfitriao');
    return true;
  }

  const resposta = await sdk.users.show({ id: authorId });
  const utilizador = resposta?.data?.data;
  const docs = readDocs(utilizador?.attributes?.profile?.privateData?.verification || {});
  return accountStatusFrom(docs) === ACCOUNT_STATUS.APPROVED && podePublicar(utilizador);
};

module.exports = {
  ANUNCIANTE_USER_TYPE,
  verificationUserTypes,
  postingAllowedUserTypes,
  syncPostingPermission,
  EXEMPT_MARKER,
  DENIED_MARKER,
  mayPostListings,
  STATUS,
  ACCOUNT_STATUS,
  REQUIRED_DOCS,
  DOC_KEYS,
  ACCEPTED_MIME,
  MAX_BYTES,
  UPLOAD_LIMITS,
  isAnunciante,
  readDocs,
  accountStatusFrom,
  syncPermissions,
  podePublicar,
  anfitriaoPodeReceber,
  buildObjectKey,
  publicShape,
};
