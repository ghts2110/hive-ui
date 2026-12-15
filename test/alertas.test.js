import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), 'hive-alertas-'));
const {padrao, normalizar, ler, salvar, avaliar, acompanhar, resolver} = await import('../sidebar/alertas.js');
test.after(() => rmSync(process.env.XDG_CACHE_HOME, {recursive: true, force: true}));

const agora = new Date(2026, 0, 15, 12).getTime() / 1000; // meio-dia local: +/- 1h não cruza o dia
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

test('semanal: a cada fatia de 20% gasta no dia', () => {
	const semana = agora + 86400;
	const u = ps => `0 ${agora + 3600} ${ps} ${semana}`;
	// Dia começou em 31%: só alerta ao chegar a 51%.
	let resolvidos = acompanhar({uso: u(31), agora});
	assert.equal(resolvidos.base.base, 31);
	assert.equal(avaliar({uso: u(50), config: ligado, resolvidos, agora}), undefined);
	const primeiro = avaliar({uso: u(51), config: ligado, resolvidos, agora});
	assert.deepEqual([primeiro.tipo, primeiro.degrau, primeiro.gasto], ['semanal', 20, 20]);
	resolvidos = resolver(resolvidos, primeiro);
	assert.equal(avaliar({uso: u(70), config: ligado, resolvidos, agora}), undefined);
	assert.equal(avaliar({uso: u(71), config: ligado, resolvidos, agora}).degrau, 40);
});

test('semanal: primeira leitura do dia já com consumo vira o ponto de partida', () => {
	const u = `0 ${agora + 3600} 60 ${agora + 86400}`;
	assert.equal(avaliar({uso: u, config: ligado, agora}), undefined);
});

test('semanal: mesmo dia e semana mantém o ponto de partida; queda de % não alerta', () => {
	const semana = agora + 86400;
	const u = ps => `0 ${agora + 3600} ${ps} ${semana}`;
	const resolvidos = acompanhar({uso: u(10), agora});
	assert.equal(acompanhar({uso: u(25), resolvidos, agora}).base.base, 10);
	assert.equal(acompanhar({uso: u(10), resolvidos, agora}), resolvidos);
	assert.equal(avaliar({uso: u(5), config: ligado, resolvidos, agora}), undefined);
});

test('semanal: virada do dia regrava o ponto de partida', () => {
	const semana = agora + 3 * 86400;
	const u = ps => `0 ${agora + 3600} ${ps} ${semana}`;
	let resolvidos = acompanhar({uso: u(10), agora});
	const alerta = avaliar({uso: u(30), config: ligado, resolvidos, agora});
	resolvidos = resolver(resolvidos, alerta);
	const amanha = agora + 86400;
	resolvidos = acompanhar({uso: u(35), resolvidos, agora: amanha});
	assert.equal(resolvidos.base.base, 35);
	assert.equal(avaliar({uso: u(54), config: ligado, resolvidos, agora: amanha}), undefined);
	assert.equal(avaliar({uso: u(55), config: ligado, resolvidos, agora: amanha}).degrau, 20);
});

test('semanal: reset do limite no meio do dia recalcula o ponto de partida', () => {
	const u = (ps, rs) => `0 ${agora + 3600} ${ps} ${rs}`;
	let resolvidos = acompanhar({uso: u(80, agora + 3600), agora});
	// Semana nova: % cai e a renovação muda.
	resolvidos = acompanhar({uso: u(2, agora + 604800), resolvidos, agora: agora + 3600});
	assert.equal(resolvidos.base.base, 2);
	assert.equal(avaliar({uso: u(21, agora + 604800), config: ligado, resolvidos, agora: agora + 3600}), undefined);
	assert.equal(avaliar({uso: u(22, agora + 604800), config: ligado, resolvidos, agora: agora + 3600}).degrau, 20);
	// Só o % cai, sem mudar a renovação.
	resolvidos = acompanhar({uso: u(1, agora + 604800), resolvidos, agora: agora + 3700});
	assert.equal(resolvidos.base.base, 1);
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

test('semanal: queda depois de um alerta ou abaixo da última leitura recalcula e libera a fatia', () => {
	const semana = agora + 86400;
	const u = ps => `0 ${agora + 3600} ${ps} ${semana}`;
	let resolvidos = acompanhar({uso: u(10), agora});
	resolvidos = resolver(resolvidos, avaliar({uso: u(30), config: ligado, resolvidos, agora}));
	// 10 -> 35 -> 15: cai abaixo da última leitura, ainda acima da base antiga.
	resolvidos = acompanhar({uso: u(35), resolvidos, agora});
	resolvidos = acompanhar({uso: u(15), resolvidos, agora});
	assert.equal(resolvidos.base.base, 15);
	assert.equal(resolvidos.semanal, undefined);
	assert.equal(avaliar({uso: u(35), config: ligado, resolvidos, agora}).degrau, 20);
});

test('semanal: decisão de alerta de ponto de partida antigo é ignorada e decimais não escapam da fatia', () => {
	const semana = agora + 86400;
	const u = ps => `0 ${agora + 3600} ${ps} ${semana}`;
	let resolvidos = acompanhar({uso: u(10), agora});
	const alerta = avaliar({uso: u(30), config: ligado, resolvidos, agora});
	resolvidos = acompanhar({uso: u(5), resolvidos, agora});
	assert.equal(resolver(resolvidos, alerta).semanal, undefined);
	resolvidos = acompanhar({uso: u(12.3), resolvidos, agora});
	assert.equal(avaliar({uso: u(32.3), config: ligado, resolvidos, agora}).degrau, 20);
});
