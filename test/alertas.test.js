import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), 'hive-alertas-'));
const {padrao, normalizar, ler, salvar, avaliar, resolver} = await import('../sidebar/alertas.js');
test.after(() => rmSync(process.env.XDG_CACHE_HOME, {recursive: true, force: true}));

const agora = 1_000_000;
const ligado = {cinco: {ligado: true, pct: 50, min: 150}, semanal: {ligado: true, passo: 20}};
// 5h: renova daqui a 3h, ou seja, 2h gastas.
const uso = (p5, rs = agora + 86400) => `${p5} ${agora + 3 * 3600} ${0} ${rs}`;

test('tudo começa desligado e nada alerta', () => {
	assert.equal(padrao().cinco.ligado, false);
	assert.equal(avaliar({uso: uso(90), config: padrao(), agora}), undefined);
});

test('janela de 5h: mais de 50% em menos de 2h30', () => {
	assert.equal(avaliar({uso: uso(50), config: ligado, agora}), undefined);
	assert.deepEqual(avaliar({uso: uso(51), config: ligado, agora}), {tipo: 'cinco', pct: 51, minutos: 120, janela: agora + 3 * 3600});
	// 3h gastas: passou do prazo.
	assert.equal(avaliar({uso: `80 ${agora + 2 * 3600} 0 ${agora + 86400}`, config: ligado, agora}), undefined);
});

test('janela de 5h: depois de continuar não pergunta até a janela renovar', () => {
	const alerta = avaliar({uso: uso(70), config: ligado, agora});
	const resolvidos = resolver({}, alerta);
	assert.equal(avaliar({uso: uso(80), config: ligado, resolvidos, agora}), undefined);
	const nova = agora + 6 * 3600;
	assert.equal(avaliar({uso: `70 ${nova + 3 * 3600} 0 ${agora + 86400}`, config: ligado, resolvidos, agora: nova}).tipo, 'cinco');
});

test('semanal: a cada passo de 20%', () => {
	const semana = agora + 86400;
	const u = ps => `0 ${agora + 3600} ${ps} ${semana}`;
	assert.equal(avaliar({uso: u(19), config: ligado, agora}), undefined);
	const primeiro = avaliar({uso: u(23), config: ligado, agora});
	assert.deepEqual([primeiro.tipo, primeiro.degrau], ['semanal', 20]);
	const resolvidos = resolver({}, primeiro);
	assert.equal(avaliar({uso: u(39), config: ligado, resolvidos, agora}), undefined);
	assert.equal(avaliar({uso: u(41), config: ligado, resolvidos, agora}).degrau, 40);
	// Semana nova recomeça do zero.
	assert.equal(avaliar({uso: `0 ${agora + 3600} 25 ${semana + 604800}`, config: ligado, resolvidos, agora}).degrau, 20);
});

test('sem dado de uso não alerta', () => {
	for (const u of ['', undefined, 'NaN NaN NaN NaN', `90 ${agora - 1} 90 ${agora - 1}`]) assert.equal(avaliar({uso: u, config: ligado, agora}), undefined);
});

test('configuração é validada e guardada por agente', () => {
	assert.deepEqual(normalizar({cinco: {ligado: 'sim', pct: 500, min: -3}, semanal: {passo: 'x'}}), {cinco: {ligado: false, pct: 99, min: 5}, semanal: {ligado: false, passo: 20}});
	salvar('codex', {cinco: {ligado: true, pct: 60, min: 120}, semanal: {ligado: false, passo: 10}});
	assert.equal(ler().codex.cinco.pct, 60);
	assert.equal(ler().claude.cinco.ligado, false);
	assert.throws(() => salvar('outro', {}), /inválido/);
});
