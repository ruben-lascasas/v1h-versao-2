/**
 * POST /api/orcamento/proposta: só o anfitrião da conversa grava, e só
 * enquanto a conversa ainda não virou reserva.
 */

const mockIntegracao = { transactions: { updateMetadata: jest.fn() } };
const mockSdk = {
  transactions: { show: jest.fn() },
  currentUser: { show: jest.fn() },
  messages: { send: jest.fn() },
};

jest.mock('../api-util/sdk', () => ({
  getSdk: () => mockSdk,
  getIntegrationSdk: () => mockIntegracao,
  handleError: (res, e) => res.status(e.status || 500).json({ error: e.message }),
}));

const { proposta, mensagemDaProposta } = require('./orcamento');

const resposta = () => ({
  statusCode: 200,
  body: null,
  status(c) {
    this.statusCode = c;
    return this;
  },
  json(b) {
    this.body = b;
    return this;
  },
});

const futuro = dias => new Date(Date.now() + dias * 86400000).toISOString();

const transacao = ({ provider = 'host-1', lastTransition = 'transition/inquire' } = {}) => ({
  data: {
    data: {
      id: { uuid: 'tx-1' },
      attributes: { processName: 'default-booking', lastTransition },
      relationships: {
        provider: { data: { id: { uuid: provider } } },
        listing: { data: { id: { uuid: 'l-1' } } },
      },
    },
    included: [
      {
        id: { uuid: 'l-1' },
        type: 'listing',
        attributes: {
          price: { amount: 50000, currency: 'EUR' },
          availabilityPlan: { timezone: 'Europe/Lisbon' },
        },
      },
    ],
  },
});

const corpo = {
  transactionId: 'tx-1',
  valorEmCentimos: 120000,
  inicio: futuro(20),
  fim: futuro(21),
  validaAte: futuro(7),
  condicoes: 'Inclui limpeza.',
};

describe('POST /api/orcamento/proposta', () => {
  beforeEach(() => {
    mockIntegracao.transactions.updateMetadata.mockReset().mockResolvedValue({});
    mockSdk.messages.send.mockReset().mockResolvedValue({});
    mockSdk.currentUser.show.mockResolvedValue({ data: { data: { id: { uuid: 'host-1' } } } });
  });

  it('o anfitrião grava a proposta na metadata e escreve-a na conversa', async () => {
    mockSdk.transactions.show.mockResolvedValue(transacao());
    const res = resposta();
    await proposta({ body: corpo }, res);
    expect(res.statusCode).toBe(200);
    const escrito = mockIntegracao.transactions.updateMetadata.mock.calls[0][0];
    expect(escrito.id).toBe('tx-1');
    expect(escrito.metadata.proposta).toMatchObject({ valorEmCentimos: 120000, moeda: 'EUR' });
    expect(mockSdk.messages.send.mock.calls[0][0].content).toMatch(/1200,00\s€/);
  });

  it('o cliente não pode gravar uma proposta', async () => {
    mockSdk.transactions.show.mockResolvedValue(transacao({ provider: 'outro' }));
    const res = resposta();
    await proposta({ body: corpo }, res);
    expect(res.statusCode).toBe(403);
    expect(mockIntegracao.transactions.updateMetadata).not.toHaveBeenCalled();
  });

  it('depois de a conversa virar reserva, já não há proposta', async () => {
    mockSdk.transactions.show.mockResolvedValue(
      transacao({ lastTransition: 'transition/request-payment-after-inquiry' })
    );
    const res = resposta();
    await proposta({ body: corpo }, res);
    expect(res.statusCode).toBe(409);
  });

  it('valores inválidos são recusados sem gravar', async () => {
    mockSdk.transactions.show.mockResolvedValue(transacao());
    const res = resposta();
    await proposta({ body: { ...corpo, valorEmCentimos: -5 } }, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('valor-invalido');
    expect(mockIntegracao.transactions.updateMetadata).not.toHaveBeenCalled();
  });

  it('a mensagem diz valor, datas, validade e como aceitar', () => {
    const texto = mensagemDaProposta(
      {
        valorEmCentimos: 80000,
        moeda: 'EUR',
        inicio: '2026-12-20T09:00:00Z',
        fim: '2026-12-20T18:00:00Z',
        validaAte: '2026-12-15T23:59:00Z',
        condicoes: '',
      },
      'Europe/Lisbon'
    );
    expect(texto).toMatch(/800,00\s€/);
    expect(texto).toContain('20/12/2026, 09:00');
    expect(texto).toContain('Aceitar e pagar');
  });
});

describe('periodo da proposta', () => {
  const { periodo } = require('./orcamento');
  it('num aluguer ao dia diz as datas e o número de dias, sem 00:00', () => {
    expect(periodo('2026-12-19T00:00:00Z', '2026-12-21T00:00:00Z', 'Europe/Lisbon')).toBe(
      'De 19/12/2026 a 20/12/2026 (2 dias)'
    );
    // Verão em Lisboa: a meia-noite local são 23:00 UTC.
    expect(periodo('2026-07-09T23:00:00Z', '2026-07-10T23:00:00Z', 'Europe/Lisbon')).toBe(
      'No dia 10/07/2026 (1 dia)'
    );
  });
  it('com horas, diz as horas', () => {
    expect(periodo('2026-12-19T19:00:00Z', '2026-12-20T01:00:00Z', 'Europe/Lisbon')).toBe(
      'De 19/12/2026, 19:00 a 20/12/2026, 01:00'
    );
  });
});
