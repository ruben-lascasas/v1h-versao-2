import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import OrcamentoNaConversa from './OrcamentoNaConversa';
import {
  publicDataDasOpcoes,
  opcoesIniciais,
} from '../../EditListingPage/EditListingWizard/EditListingPricingPanel/OpcoesDePreco';

const futuro = dias => new Date(Date.now() + dias * 86400000).toISOString();

const anuncio = (publicData = {}) => ({
  attributes: {
    price: { amount: 50000, currency: 'EUR' },
    availabilityPlan: { timezone: 'Europe/Lisbon' },
    publicData: { unitType: 'day', precoSobOrcamento: true, ...publicData },
  },
});

const conversa = ({ proposta, pedido } = {}) => ({
  id: { uuid: 'tx-1' },
  attributes: {
    lastTransition: 'transition/inquire',
    protectedData: pedido ? { pedidoOrcamento: pedido } : {},
    metadata: proposta ? { proposta } : {},
  },
});

const proposta = {
  valorEmCentimos: 120000,
  moeda: 'EUR',
  inicio: futuro(20),
  fim: futuro(21),
  validaAte: futuro(5),
  condicoes: 'Inclui limpeza.',
};

describe('OrcamentoNaConversa', () => {
  afterEach(() => {
    delete global.fetch;
  });

  it('o cliente vê a proposta e, ao aceitar, segue com o valor e as datas dela', () => {
    const onAceitar = jest.fn();
    render(
      <OrcamentoNaConversa
        transaction={conversa({ proposta })}
        listing={anuncio()}
        isProvider={false}
        onAceitar={onAceitar}
      />
    );
    expect(screen.getByText(/1200,00\s€/)).toBeInTheDocument();
    expect(screen.getByText('Inclui limpeza.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Aceitar e pagar' }));
    expect(onAceitar).toHaveBeenCalledWith(proposta);
  });

  it('com a proposta expirada, não há botão de aceitar', () => {
    render(
      <OrcamentoNaConversa
        transaction={conversa({ proposta: { ...proposta, validaAte: futuro(-1) } })}
        listing={anuncio()}
        isProvider={false}
        onAceitar={jest.fn()}
      />
    );
    expect(screen.getByText('Esta proposta expirou.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aceitar e pagar' })).toBeNull();
  });

  it('sem proposta, o cliente sabe que está à espera', () => {
    render(<OrcamentoNaConversa transaction={conversa()} listing={anuncio()} isProvider={false} />);
    expect(screen.getByText(/ainda não enviou a proposta/)).toBeInTheDocument();
  });

  it('num anúncio normal, sem proposta, nada aparece ao cliente', () => {
    const { container } = render(
      <OrcamentoNaConversa
        transaction={conversa()}
        listing={anuncio({ precoSobOrcamento: false })}
        isProvider={false}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('o anfitrião vê o pedido e envia a proposta com o período no fuso do espaço', async () => {
    const onPropostaEnviada = jest.fn();
    global.fetch = jest.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ proposta: {} }) })
    );
    render(
      <OrcamentoNaConversa
        transaction={conversa({
          pedido: { unidade: 'day', dataInicio: '2027-07-10', dataFim: '2027-07-11', pessoas: 80, tipo: 'Jantar' },
        })}
        listing={anuncio()}
        isProvider
        onPropostaEnviada={onPropostaEnviada}
      />
    );
    expect(screen.getByText('Jantar')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('ex.: 1200'), { target: { value: '1.250,50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar proposta' }));

    await waitFor(() => expect(onPropostaEnviada).toHaveBeenCalled());
    const corpo = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(corpo.valorEmCentimos).toBe(125050);
    // Dois dias em julho, em Lisboa: da meia-noite de 10 à meia-noite de 12 (UTC+1).
    expect(corpo.inicio).toBe('2027-07-09T23:00:00.000Z');
    expect(corpo.fim).toBe('2027-07-11T23:00:00.000Z');
  });

  it('o anfitrião vê o erro do servidor em português', async () => {
    global.fetch = jest.fn(() =>
      Promise.resolve({ ok: false, json: () => Promise.resolve({ error: 'inicio-no-passado' }) })
    );
    render(<OrcamentoNaConversa transaction={conversa()} listing={anuncio()} isProvider />);
    fireEvent.change(screen.getByPlaceholderText('ex.: 1200'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar proposta' }));
    expect(await screen.findByText('O início já passou.')).toBeInTheDocument();
  });
});

describe('OpcoesDePreco', () => {
  it('começa desligado num anúncio que nunca mexeu nisto', () => {
    expect(opcoesIniciais({ unitType: 'day' })).toEqual({
      precoSobOrcamento: false,
      acrescimoFimDeSemana: '',
    });
  });

  it('grava a percentagem como número, vazio como null, e recusa valores fora do intervalo', () => {
    expect(publicDataDasOpcoes({ precoSobOrcamento: true, acrescimoFimDeSemana: '20' })).toEqual({
      precoSobOrcamento: true,
      acrescimoFimDeSemana: 20,
    });
    expect(publicDataDasOpcoes({ precoSobOrcamento: false, acrescimoFimDeSemana: '' })).toEqual({
      precoSobOrcamento: false,
      acrescimoFimDeSemana: null,
    });
    expect(publicDataDasOpcoes({ acrescimoFimDeSemana: '250' })).toBeNull();
    expect(publicDataDasOpcoes({ acrescimoFimDeSemana: '7.5' })).toBeNull();
  });
});

describe('codigoParaDatas', () => {
  const { codigoParaDatas } = require('../../../util/orcamento');
  const reserva = (start, end) => ({ attributes: { start: new Date(start), end: new Date(end) } });

  it('uma reserva por orçamento de meia-noite a meia-noite mostra-se como ao dia', () => {
    expect(
      codigoParaDatas('line-item/orcamento', reserva('2026-12-19T00:00:00Z', '2026-12-21T00:00:00Z'), 'Europe/Lisbon')
    ).toBe('line-item/day');
    // Verão: a meia-noite em Lisboa são 23:00 UTC.
    expect(
      codigoParaDatas('line-item/orcamento', reserva('2026-07-09T23:00:00Z', '2026-07-10T23:00:00Z'), 'Europe/Lisbon')
    ).toBe('line-item/day');
  });

  it('com horas mostra-se com horas, e as outras linhas ficam como estão', () => {
    expect(
      codigoParaDatas('line-item/orcamento', reserva('2026-12-19T19:00:00Z', '2026-12-20T01:00:00Z'), 'Europe/Lisbon')
    ).toBe('line-item/hour');
    expect(codigoParaDatas('line-item/day', null, 'Europe/Lisbon')).toBe('line-item/day');
  });
});
