/**
 * A purga dos ficheiros não pode desfazer a verificação.
 *
 * Em 12/11/2026 a retenção apagou os ficheiros dos anfitriões aprovados em
 * agosto — e com eles a `key` —, e o leitor passou a contá-los como "por
 * enviar". Estas são as regras que impedem isso de voltar a acontecer.
 */

let mockSdkAtual = null;
jest.mock('./sdk', () => ({ getIntegrationSdk: () => mockSdkAtual }));

const { readDocs, STATUS, ACCOUNT_STATUS } = require('./verification');

const aprovadoPurgado = {
  status: 'aprovado',
  reviewedAt: '2026-08-13T12:59:45.000Z',
  reviewedBy: 'admin@venue1hub.com',
  uploadedAt: '2026-08-13T12:59:25.078Z',
  purgedAt: '2026-11-12T03:30:03.207Z',
  reason: null,
};

describe('readDocs depois da purga', () => {
  it('um documento aprovado continua aprovado sem o ficheiro', () => {
    const docs = readDocs({
      docs: {
        identificacao: aprovadoPurgado,
        morada_anunciante: aprovadoPurgado,
        morada_espaco: aprovadoPurgado,
        titularidade: aprovadoPurgado,
      },
    });
    Object.values(docs).forEach(d => expect(d.status).toBe(STATUS.APPROVED));
  });

  it('um recusado continua recusado, com o motivo', () => {
    const docs = readDocs({
      docs: { identificacao: { ...aprovadoPurgado, status: 'recusado', reason: 'ilegível' } },
    });
    expect(docs.identificacao).toMatchObject({ status: 'recusado', reason: 'ilegível' });
  });

  it('um documento nunca revisto e purgado volta a "por enviar"', () => {
    const docs = readDocs({ docs: { identificacao: { ...aprovadoPurgado, status: 'pendente' } } });
    expect(docs.identificacao.status).toBe(STATUS.MISSING);
  });

  it('sem purga nem ficheiro, continua "por enviar"', () => {
    const docs = readDocs({ docs: { identificacao: { status: 'aprovado' } } });
    expect(docs.identificacao.status).toBe(STATUS.MISSING);
  });

  it('com ficheiro, fica como estava', () => {
    const docs = readDocs({ docs: { identificacao: { key: 'k', status: 'pendente' } } });
    expect(docs.identificacao.status).toBe('pendente');
    expect(ACCOUNT_STATUS.APPROVED).toBe('aprovado');
  });
});

describe('ressincronizarVerificacoes', () => {
  const { ressincronizarVerificacoes } = require('./verificationList');

  it('repõe a conta aprovada que a purga tinha dado como por verificar', async () => {
    const docs = {
      identificacao: aprovadoPurgado,
      morada_anunciante: aprovadoPurgado,
      morada_espaco: aprovadoPurgado,
      titularidade: aprovadoPurgado,
    };
    const conta = {
      id: { uuid: 'host-1' },
      attributes: {
        profile: {
          publicData: { userType: 'anunciante' },
          privateData: { verification: { docs, appliedStatus: 'nao_iniciado:juridico-ok:pre-publicacao' } },
          metadata: { podeReceberReservas: false },
        },
      },
    };
    const escritos = [];
    const sdk = {
      users: {
        query: async () => ({ data: { data: [conta], meta: { totalPages: 1 } } }),
        updateProfile: async p => escritos.push(p),
        updatePermissions: async () => ({}),
      },
    };
    mockSdkAtual = sdk;

    const r = await ressincronizarVerificacoes(sdk);
    expect(r.vistas).toBe(1);
    expect(r.corrigidas[0]).toMatchObject({ userId: 'host-1', status: 'aprovado' });
    const metadata = escritos.find(p => p.metadata);
    expect(metadata.metadata.verificationStatus).toBe('aprovado');
  });
});
