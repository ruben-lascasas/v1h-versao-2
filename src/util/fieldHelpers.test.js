
describe('isFieldForListingType: campos só de espaço', () => {
  const { isFieldForListingType: paraTipo } = require('./fieldHelpers');
  const semLimite = key => ({ key, listingTypeConfig: { limitToListingTypeIds: false } });

  it('esconde usos, número de pessoas e comodidades nos serviços', () => {
    ['usos', 'numero_pessoas', 'comodidades'].forEach(k => {
      expect(paraTipo('servico', semLimite(k))).toBe(false);
    });
  });

  it('mantém esses campos nos espaços e os do serviço nos serviços', () => {
    expect(paraTipo('espaco', semLimite('numero_pessoas'))).toBe(true);
    expect(paraTipo('espaco', { key: 'usos' })).toBe(true);
    expect(
      paraTipo('servico', {
        key: 'categoria_de_servico',
        listingTypeConfig: { limitToListingTypeIds: true, listingTypeIds: ['servico'] },
      })
    ).toBe(true);
  });
});
