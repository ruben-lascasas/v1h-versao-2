/**
 * Preço sob orçamento e acréscimo de fim de semana: o que se cobra, e o que se
 * recusa. Os anúncios sem estas opções têm de continuar exatamente iguais.
 */

const { types } = require('sharetribe-flex-sdk');
const { Money } = types;
const { transactionLineItems } = require('./lineItems');
const {
  validarNovaProposta,
  propostaEmVigor,
  propostaParaPagamento,
} = require('./orcamento');
const { diasDeFimDeSemana, horasDeFimDeSemana } = require('./fimDeSemana');

const AGORA = new Date('2026-12-08T10:00:00Z');
const LISBOA = 'Europe/Lisbon';

const anuncio = (publicData = {}, preco = 10000) => ({
  attributes: {
    price: new Money(preco, 'EUR'),
    availabilityPlan: { timezone: LISBOA },
    publicData: { unitType: 'day', priceVariationsEnabled: false, ...publicData },
  },
});

const comissao = { percentage: 12.5 };
const total = linhas =>
  linhas
    .filter(l => l.includeFor.includes('customer'))
    .reduce((s, l) => s + (l.lineTotal ? l.lineTotal.amount : l.unitPrice.amount * l.quantity), 0);

describe('validarNovaProposta', () => {
  const base = {
    valorEmCentimos: 80000,
    moeda: 'EUR',
    inicio: '2026-12-20T09:00:00Z',
    fim: '2026-12-20T18:00:00Z',
    validaAte: '2026-12-15T23:59:00Z',
    condicoes: '  Inclui limpeza.\r\nSem som depois das 23h. ',
  };

  it('aceita uma proposta normal e limpa as condições', () => {
    const r = validarNovaProposta(base, { agora: AGORA });
    expect(r.ok).toBe(true);
    expect(r.proposta.valorEmCentimos).toBe(80000);
    expect(r.proposta.condicoes).toBe('Inclui limpeza.\nSem som depois das 23h.');
  });

  it.each([
    [{ valorEmCentimos: 0 }, 'valor-invalido'],
    [{ valorEmCentimos: 12.5 }, 'valor-invalido'],
    [{ valorEmCentimos: 20000000 }, 'valor-demasiado-alto'],
    [{ fim: '2026-12-20T08:00:00Z' }, 'datas-invalidas'],
    [{ inicio: '2026-12-01T09:00:00Z' }, 'inicio-no-passado'],
    [{ validaAte: '2026-12-01T09:00:00Z' }, 'validade-invalida'],
    [{ validaAte: '2027-03-01T09:00:00Z' }, 'validade-demasiado-longa'],
    [{ condicoes: 'x'.repeat(2001) }, 'condicoes-demasiado-longas'],
  ])('recusa %j', (alteracao, erro) => {
    expect(validarNovaProposta({ ...base, ...alteracao }, { agora: AGORA })).toEqual({
      ok: false,
      erro,
    });
  });

  it('a validade nunca passa do início do evento', () => {
    const r = validarNovaProposta(
      { ...base, inicio: '2026-12-10T09:00:00Z', fim: '2026-12-10T18:00:00Z', validaAte: '2026-12-20T00:00:00Z' },
      { agora: AGORA }
    );
    expect(r.proposta.validaAte).toBe('2026-12-10T09:00:00.000Z');
  });
});

describe('propostaParaPagamento', () => {
  const proposta = {
    valorEmCentimos: 80000,
    moeda: 'EUR',
    inicio: '2026-12-20T09:00:00.000Z',
    fim: '2026-12-20T18:00:00.000Z',
    validaAte: '2026-12-15T23:59:00.000Z',
  };

  it('devolve a proposta quando as datas são exatamente as dela', () => {
    expect(
      propostaParaPagamento({
        metadata: { proposta },
        bookingStart: new Date('2026-12-20T09:00:00Z'),
        bookingEnd: new Date('2026-12-20T18:00:00Z'),
        agora: AGORA,
      })
    ).toBe(proposta);
  });

  it('recusa sem proposta, com proposta expirada ou com outras datas', () => {
    const pedir = (metadata, ini, fim, agora = AGORA) => () =>
      propostaParaPagamento({ metadata, bookingStart: ini, bookingEnd: fim, agora });
    expect(pedir({}, proposta.inicio, proposta.fim)).toThrow('sem-proposta');
    expect(pedir({ proposta }, proposta.inicio, proposta.fim, new Date('2026-12-16T00:00:00Z'))).toThrow(
      'proposta-expirada'
    );
    expect(pedir({ proposta }, proposta.inicio, '2026-12-20T20:00:00Z')).toThrow('datas-diferentes');
    expect(propostaEmVigor({ proposta }, new Date('2026-12-16T00:00:00Z'))).toBeNull();
  });
});

describe('transactionLineItems com orçamento', () => {
  const proposta = { valorEmCentimos: 80000, moeda: 'EUR' };

  it('cobra o valor acordado numa linha só, com a comissão sobre ele', () => {
    const linhas = transactionLineItems(
      anuncio({ precoSobOrcamento: true }),
      { bookingStart: '2026-12-20T09:00:00Z', bookingEnd: '2026-12-22T09:00:00Z' },
      comissao,
      null,
      { proposta }
    );
    expect(linhas[0]).toMatchObject({ code: 'line-item/orcamento', quantity: 1 });
    expect(linhas[0].unitPrice.amount).toBe(80000);
    const comissaoAnfitriao = linhas.find(l => l.code === 'line-item/provider-commission');
    expect(comissaoAnfitriao.unitPrice.amount).toBe(80000);
    expect(comissaoAnfitriao.percentage).toBe(-12.5);
  });

  it('num anúncio sob orçamento, sem proposta não há preço', () => {
    expect(() =>
      transactionLineItems(
        anuncio({ precoSobOrcamento: true }),
        { bookingStart: '2026-12-20T00:00:00Z', bookingEnd: '2026-12-21T00:00:00Z' },
        comissao,
        null
      )
    ).toThrow('orcamento-obrigatorio');
  });

  it('uma "proposta" enviada pelo browser dentro de orderData é ignorada', () => {
    const linhas = transactionLineItems(
      anuncio(),
      {
        bookingStart: '2026-12-21T00:00:00Z',
        bookingEnd: '2026-12-22T00:00:00Z',
        proposta: { valorEmCentimos: 1, moeda: 'EUR' },
      },
      comissao,
      null
    );
    expect(linhas[0].code).toBe('line-item/day');
    expect(linhas[0].unitPrice.amount).toBe(10000);
  });
});

describe('acréscimo de fim de semana', () => {
  it('conta os dias e as horas de sábado e domingo no fuso do espaço', () => {
    // Sexta 18/12 a segunda 21/12 (exclusivo): sexta, sábado, domingo.
    expect(diasDeFimDeSemana('2026-12-18T00:00:00Z', '2026-12-21T00:00:00Z', LISBOA)).toBe(2);
    // Verão: a meia-noite de sábado em Lisboa são 23:00 UTC de sexta.
    expect(diasDeFimDeSemana('2026-07-10T23:00:00Z', '2026-07-11T23:00:00Z', LISBOA)).toBe(1);
    // Sexta 22:00 a sábado 02:00: duas horas de sábado.
    expect(horasDeFimDeSemana('2026-12-18T22:00:00Z', '2026-12-19T02:00:00Z', LISBOA)).toBe(2);
  });

  it('acrescenta uma linha só para as unidades de fim de semana, e a comissão inclui-a', () => {
    const linhas = transactionLineItems(
      anuncio({ acrescimoFimDeSemana: 20 }),
      { bookingStart: '2026-12-18T00:00:00Z', bookingEnd: '2026-12-21T00:00:00Z' },
      comissao,
      null
    );
    const base = linhas.find(l => l.code === 'line-item/day');
    const fds = linhas.find(l => l.code === 'line-item/acrescimo-fim-de-semana');
    expect(base.quantity).toBe(3);
    expect(fds.quantity).toBe(2);
    expect(fds.unitPrice.amount).toBe(2000);
    const comissaoAnfitriao = linhas.find(l => l.code === 'line-item/provider-commission');
    expect(comissaoAnfitriao.unitPrice.amount).toBe(30000 + 4000);
  });

  it('não muda nada numa reserva só em dias úteis, nem num anúncio sem acréscimo', () => {
    const semana = { bookingStart: '2026-12-21T00:00:00Z', bookingEnd: '2026-12-23T00:00:00Z' };
    const fimDeSemana = { bookingStart: '2026-12-19T00:00:00Z', bookingEnd: '2026-12-20T00:00:00Z' };
    const com = transactionLineItems(anuncio({ acrescimoFimDeSemana: 20 }), semana, comissao, null);
    const sem = transactionLineItems(anuncio(), fimDeSemana, comissao, null);
    expect(com.map(l => l.code)).toEqual(['line-item/day', 'line-item/provider-commission']);
    expect(sem.map(l => l.code)).toEqual(['line-item/day', 'line-item/provider-commission']);
    expect(total(sem)).toBe(10000);
  });

  it('nas reservas à hora conta as horas de fim de semana', () => {
    const linhas = transactionLineItems(
      anuncio({ unitType: 'hour', acrescimoFimDeSemana: 50 }, 2000),
      { bookingStart: '2026-12-19T10:00:00Z', bookingEnd: '2026-12-19T13:00:00Z' },
      comissao,
      null
    );
    const fds = linhas.find(l => l.code === 'line-item/acrescimo-fim-de-semana');
    expect(fds.quantity).toBe(3);
    expect(fds.unitPrice.amount).toBe(1000);
  });
});
