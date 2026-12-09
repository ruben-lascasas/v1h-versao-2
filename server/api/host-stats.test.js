const mockQuery = jest.fn();
jest.mock('../api-util/sdk', () => ({
  getSdk: () => ({ transactions: { query: mockQuery } }),
}));

const hostStats = require('./host-stats');

const uuid = id => ({ uuid: id });

const resposta = () => {
  const res = { statusCode: 200 };
  res.status = jest.fn(c => ((res.statusCode = c), res));
  res.json = jest.fn(b => ((res.body = b), res));
  return res;
};

describe('host-stats', () => {
  beforeEach(() => mockQuery.mockReset());

  it("pede as transações como anfitrião com only: 'sale' (a API recusa 'provider')", async () => {
    mockQuery.mockResolvedValue({ data: { data: [], included: [] } });
    await hostStats({}, resposta());
    expect(mockQuery.mock.calls[0][0].only).toBe('sale');
  });

  it('liga reserva e anúncio pelas relações { id: { uuid } }', async () => {
    const agora = new Date();
    const inicio = new Date(agora.getFullYear(), agora.getMonth() + 1, 3);
    const fim = new Date(agora.getFullYear(), agora.getMonth() + 1, 5);
    mockQuery.mockResolvedValue({
      data: {
        data: [
          {
            id: uuid('t1'),
            type: 'transaction',
            attributes: { createdAt: agora, lastTransition: 'transition/accept', payinTotal: { amount: 10000 } },
            relationships: {
              booking: { data: { id: uuid('b1'), type: 'booking' } },
              listing: { data: { id: uuid('l1'), type: 'listing' } },
            },
          },
        ],
        included: [
          { id: uuid('b1'), type: 'booking', attributes: { start: inicio, end: fim } },
          { id: uuid('l1'), type: 'listing', attributes: { title: 'Sala Mira' } },
        ],
      },
    });
    const res = resposta();
    await hostStats({}, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.upcomingBookings).toEqual([
      expect.objectContaining({ listingTitle: 'Sala Mira', amount: 10000 }),
    ]);
  });
});
