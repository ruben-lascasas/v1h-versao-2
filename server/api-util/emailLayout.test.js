process.env.REACT_APP_MARKETPLACE_ROOT_URL = 'https://venue1hub.com';

const L = require('./emailLayout');
const { paraEquipa, paraDenunciante } = require('./denunciaEmails');

describe('moldura comum dos emails', () => {
  it('leva o logótipo, a língua e o título', () => {
    const html = L.moldura({ en: false, titulo: 'Olá', corpo: L.p('x') });
    expect(html).toContain('lang="pt"');
    expect(html).toContain('https://venue1hub.com/static/media/V1H-LOGO-WHITE.png');
    expect(html).toContain('>Olá</h1>');
  });

  it('escapa o que vem do utilizador na ficha e na lista', () => {
    const ficha = L.ficha([['Nome', '<script>x</script>']]);
    expect(ficha).not.toContain('<script>');
    const lista = L.listaDeLigacoes([{ titulo: 'Sala <b>', url: 'https://venue1hub.com/l/a/1' }]);
    expect(lista).toContain('Sala &lt;b&gt;');
  });

  it('a ficha ignora linhas sem valor', () => {
    expect(L.ficha([['A', null], ['B', '']])).toBe('');
  });

  it('monta o endereço do anúncio sem acentos', () => {
    expect(L.urlAnuncio('abc', 'Sala de Reunião Açores')).toBe(
      'https://venue1hub.com/l/sala-de-reuniao-acores/abc'
    );
  });

  it('saúda com e sem nome', () => {
    expect(L.saudacao(false, 'Ana')).toBe('Olá Ana,');
    expect(L.saudacao(false, '')).toBe('Olá,');
    expect(L.saudacao(true, null)).toBe('Hi,');
  });
});

describe('emails de denúncia', () => {
  const base = {
    tipo: 'anuncio',
    alvo: 'Sala <b>',
    alvoId: 'l1',
    motivo: 'Fraude',
    descricao: 'linha 1\nlinha 2',
    denuncianteEmail: 'a@b.pt',
    denuncianteId: 'u1',
  };

  it('só aceita links do próprio site', () => {
    const fora = paraEquipa({ ...base, alvoUrl: 'https://outro.com/x' });
    expect(fora.html).not.toContain('outro.com');
    const nosso = paraEquipa({ ...base, alvoUrl: 'https://venue1hub.com/l/sala/l1' });
    expect(nosso.html).toContain('https://venue1hub.com/l/sala/l1');
  });

  it('escapa a descrição e mantém as quebras de linha', () => {
    const { html } = paraEquipa({ ...base, alvoUrl: '' });
    expect(html).toContain('Sala &lt;b&gt;');
    expect(html).toContain('linha 1<br />linha 2');
  });

  it('a confirmação segue a língua de quem denunciou', () => {
    expect(paraDenunciante({ ...base, en: true }).subject).toMatch(/^We received your report/);
    expect(paraDenunciante({ ...base, en: false }).subject).toMatch(/^Recebemos a sua denúncia/);
  });
});
