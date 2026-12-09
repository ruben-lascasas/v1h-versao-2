/**
 * POST /api/orcamento/proposta
 * body: { transactionId, valorEmCentimos, inicio, fim, condicoes, validaAte }
 *
 * O anfitrião responde a um pedido de orçamento (ou a qualquer conversa sobre
 * um espaço) com uma proposta. Ver api-util/orcamento.js para o percurso todo.
 *
 * QUEM PODE
 *
 * A transação é lida pelo SDK do próprio utilizador, por isso só a vê quem faz
 * parte dela; e só o anfitrião dessa transação grava. A proposta vai para a
 * metadata pela Integration API — a única que escreve metadata — e o cliente
 * não a consegue alterar.
 *
 * A proposta é também escrita na conversa, como mensagem do anfitrião: fica no
 * histórico e a Sharetribe avisa o cliente por email, como em qualquer
 * mensagem nova.
 */

const { getSdk, getIntegrationSdk, handleError } = require('../api-util/sdk');
const { validarNovaProposta } = require('../api-util/orcamento');

const CONVERSA = 'transition/inquire';

const euros = (centimos, moeda) => {
  try {
    return new Intl.NumberFormat('pt-PT', { style: 'currency', currency: moeda }).format(
      centimos / 100
    );
  } catch (_) {
    return `${(centimos / 100).toFixed(2)} ${moeda}`;
  }
};

const quando = (iso, timeZone) => {
  try {
    return new Intl.DateTimeFormat('pt-PT', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch (_) {
    return iso;
  }
};

/**
 * O período como se diz a uma pessoa. Um aluguer ao dia vai da meia-noite à
 * meia-noite do dia a seguir ao último; escrever "de 19/12 00:00 a 21/12
 * 00:00" é exato e confunde toda a gente. Quando começa e acaba à meia-noite
 * do espaço, diz-se "de 19/12/2026 a 20/12/2026 (2 dias)".
 */
const periodo = (inicio, fim, timeZone) => {
  const partes = iso => {
    const p = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .reduce((acc, x) => ({ ...acc, [x.type]: x.value }), {});
    return { data: `${p.day}/${p.month}/${p.year}`, meiaNoite: p.hour === '00' && p.minute === '00' };
  };
  try {
    const i = partes(inicio);
    const f = partes(fim);
    const dias = Math.round((new Date(fim) - new Date(inicio)) / 86400000);
    if (i.meiaNoite && f.meiaNoite && dias >= 1) {
      const ultimo = partes(new Date(new Date(fim).getTime() - 12 * 3600000).toISOString()).data;
      return dias === 1
        ? `No dia ${i.data} (1 dia)`
        : `De ${i.data} a ${ultimo} (${dias} dias)`;
    }
  } catch (_) {
    // segue para o formato com horas
  }
  return `De ${quando(inicio, timeZone)} a ${quando(fim, timeZone)}`;
};

const mensagemDaProposta = (p, timeZone) =>
  [
    `Proposta de orçamento: ${euros(p.valorEmCentimos, p.moeda)}.`,
    `${periodo(p.inicio, p.fim, timeZone)}.`,
    `Válida até ${quando(p.validaAte, timeZone)}.`,
    p.condicoes ? `Condições: ${p.condicoes}` : null,
    'Para aceitar, abra esta conversa na Venue1Hub e carregue em «Aceitar e pagar».',
  ]
    .filter(Boolean)
    .join('\n');

const idDe = rel => rel?.data?.id?.uuid || rel?.data?.id;

const proposta = async (req, res) => {
  const { transactionId, ...entrada } = req.body || {};
  if (!transactionId) return res.status(400).json({ error: 'transactionId-obrigatorio' });

  const integracao = getIntegrationSdk();
  if (!integracao) return res.status(503).json({ error: 'indisponivel' });

  try {
    const sdk = getSdk(req, res);
    const [txRes, euRes] = await Promise.all([
      sdk.transactions.show({ id: transactionId, include: ['listing', 'provider'] }),
      sdk.currentUser.show(),
    ]);
    const tx = txRes?.data?.data;
    const eu = euRes?.data?.data?.id?.uuid;
    if (!tx || !eu) return res.status(404).json({ error: 'transacao-nao-encontrada' });
    if (idDe(tx.relationships?.provider) !== eu) return res.status(403).json({ error: 'so-o-anfitriao' });

    const processo = String(tx.attributes?.processName || '');
    if (!processo.startsWith('default-booking')) return res.status(400).json({ error: 'processo-invalido' });
    if (tx.attributes?.lastTransition !== CONVERSA) {
      return res.status(409).json({ error: 'conversa-ja-avancou' });
    }

    const listingId = idDe(tx.relationships?.listing);
    const listing = (txRes.data.included || []).find(
      i => i.type === 'listing' && (i.id?.uuid || i.id) === listingId
    );
    const moeda = listing?.attributes?.price?.currency || 'EUR';
    const timeZone = listing?.attributes?.availabilityPlan?.timezone || 'Europe/Lisbon';

    const v = validarNovaProposta({ ...entrada, moeda });
    if (!v.ok) return res.status(400).json({ error: v.erro });

    await integracao.transactions.updateMetadata({
      id: transactionId,
      metadata: { proposta: { ...v.proposta, enviadaPor: eu } },
    });

    // Se a mensagem falhar, a proposta já está gravada e aparece na página da
    // conversa; não se desfaz por causa do aviso.
    await sdk.messages
      .send({ transactionId, content: mensagemDaProposta(v.proposta, timeZone) })
      .catch(e => console.error('[orcamento] mensagem da proposta falhou:', e?.message || e));

    return res.json({ proposta: v.proposta });
  } catch (e) {
    return handleError(res, e);
  }
};

module.exports = { proposta, mensagemDaProposta, periodo };
