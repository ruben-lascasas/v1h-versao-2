const { fetchReviewsCreatedSince, avaliacaoDoEvento } = require('./notifyExtraAlertsJob');

const evento = ({ tipo = 'review/created', estado = 'public', anterior, seq = 1, id = 'r1' }) => ({
  attributes: {
    eventType: tipo,
    sequenceId: seq,
    resourceId: { uuid: id },
    resource: {
      id: { uuid: id },
      type: 'review',
      attributes: { rating: 5, content: 'Ótimo', state: estado },
      relationships: {
        author: { data: { id: { uuid: 'autor' }, type: 'user' } },
        subject: { data: { id: { uuid: 'anfitriao' }, type: 'user' } },
        listing: { data: { id: { uuid: 'anuncio' }, type: 'listing' } },
      },
    },
    ...(anterior ? { previousValues: { attributes: { state: anterior } } } : {}),
  },
});

describe('extraAlerts: avaliações pelos eventos', () => {
  it('lê autor, destinatário e anúncio do recurso do evento', () => {
    const av = avaliacaoDoEvento(evento({}));
    expect(av.id.uuid).toBe('r1');
    expect(av.relationships.subject.data.id.uuid).toBe('anfitriao');
    expect(av.relationships.author.data.id.uuid).toBe('autor');
    expect(av.relationships.listing.data.id.uuid).toBe('anuncio');
    expect(av.attributes.rating).toBe(5);
  });

  it('aceita também a forma achatada que a CLI mostra', () => {
    const av = avaliacaoDoEvento({
      attributes: {
        eventType: 'review/created',
        resource: { id: 'r2', rating: 4, state: 'public', subject: { id: 's' }, author: { id: 'a' } },
      },
    });
    expect(av.id.uuid).toBe('r2');
    expect(av.relationships.subject.data.id.uuid).toBe('s');
  });

  it('usa events.query (a Integration API não tem reviews) e só conta as que ficam públicas', async () => {
    const query = jest.fn().mockResolvedValue({
      data: {
        data: [
          evento({ id: 'publica' }),
          evento({ id: 'pendente', estado: 'pending' }),
          evento({ id: 'publicada-depois', tipo: 'review/updated', anterior: 'pending' }),
          evento({ id: 'so-editada', tipo: 'review/updated', anterior: 'public' }),
        ],
      },
    });
    const sdk = { events: { query } };
    const avs = await fetchReviewsCreatedSince(sdk, new Date('2026-12-01'));
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ eventTypes: 'review/created,review/updated' })
    );
    expect(avs.map(a => a.id.uuid).sort()).toEqual(['publica', 'publicada-depois']);
  });
});
