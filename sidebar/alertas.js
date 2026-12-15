// Alertas de gasto do plano (janela de 5h e semanal), um conjunto por agente.
// A configuração fica em ~/.cache/hive-ui/alertas.json, todos desligados por
// padrão; o que o usuário já decidiu (continuar) vive só na sessão.
import {mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {cache} from './baixar.js';

const arquivo = join(cache, 'alertas.json');
export const padrao = () => ({cinco: {ligado: false, pct: 50, min: 150}, semanal: {ligado: false, passo: 20}});
const inteiro = (valor, min, max, base) => (Number.isFinite(valor) ? Math.min(max, Math.max(min, Math.round(valor))) : base);

// Aceita só o formato conhecido; o que faltar ou vier inválido volta ao padrão.
export function normalizar(dados) {
	const base = padrao(); const c = dados?.cinco ?? {}; const s = dados?.semanal ?? {};
	return {
		cinco: {ligado: c.ligado === true, pct: inteiro(c.pct, 1, 99, base.cinco.pct), min: inteiro(c.min, 5, 299, base.cinco.min)},
		semanal: {ligado: s.ligado === true, passo: inteiro(s.passo, 1, 100, base.semanal.passo)},
	};
}

export function ler() {
	let dados = {};
	try { dados = JSON.parse(readFileSync(arquivo, 'utf8')) || {}; } catch {}
	return {claude: normalizar(dados.claude), codex: normalizar(dados.codex)};
}

export function salvar(agente, valor) {
	if (!['claude', 'codex'].includes(agente)) throw new Error('Agente inválido.');
	const todos = {...ler(), [agente]: normalizar(valor)};
	try {
		mkdirSync(cache, {recursive: true});
		const temporario = `${arquivo}.${process.pid}`;
		writeFileSync(temporario, JSON.stringify(todos));
		renameSync(temporario, arquivo);
	} catch { throw new Error('Não foi possível salvar a configuração.'); }
	return todos;
}

// Dia local (AAAA-M-D) do instante `agora`, em segundos.
const diaDe = agora => { const d = new Date(agora * 1000); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

// O alerta semanal vale sobre o consumo do dia: guarda o % semanal com que o
// dia começou ({dia, semana, base, ultima}). Regrava na virada do dia, na semana nova
// (reset do limite) e se o % cair abaixo da última leitura (reset no meio do dia); sem registro, o
// ponto de partida é o % de agora. Devolve `resolvidos` atualizado.
export function acompanhar({uso, resolvidos = {}, agora = Date.now() / 1000}) {
	const [, , ps, rs] = (uso || '').split(' ').map(Number);
	if (!Number.isFinite(ps) || !(rs > agora)) return resolvidos;
	const b = resolvidos.base; const dia = diaDe(agora);
	if (b && b.dia === dia && b.semana === rs && ps >= b.ultima) return b.ultima === ps ? resolvidos : {...resolvidos, base: {...b, ultima: ps}};
	// Ponto de partida novo: o que já foi decidido no ponto antigo deixa de valer.
	const {semanal, ...resto} = resolvidos;
	return {...resto, base: {dia, semana: rs, base: ps, ultima: ps, gen: (b?.gen ?? 0) + 1}};
}

// `uso` é a linha da statusline: "% da janela de 5h, quando renova, % da
// semana, quando renova" (ver sidebar/uso.js). `resolvidos` guarda o que já
// foi decidido e o ponto de partida do dia: {cinco: janela que renova em,
// base: ver `acompanhar`, semanal: {semana, dia, ultimo}}. Devolve o alerta
// que vale agora ({tipo, pct, ...}) ou nada; sem dado da janela, nunca alerta.
export function avaliar({uso, config, resolvidos = {}, agora = Date.now() / 1000}) {
	const [p5, r5, ps, rs] = (uso || '').split(' ').map(Number);
	if (config.cinco.ligado && Number.isFinite(p5) && r5 > agora) {
		const gastos = (agora - (r5 - 5 * 3600)) / 60;
		if (p5 > config.cinco.pct && gastos >= 0 && gastos < config.cinco.min && Math.abs((resolvidos.cinco ?? 0) - r5) > 120) return {tipo: 'cinco', pct: Math.round(p5), minutos: Math.round(gastos), janela: r5};
	}
	if (config.semanal.ligado && Number.isFinite(ps) && rs > agora) {
		const dia = diaDe(agora);
		const atual = acompanhar({uso, resolvidos, agora}); const {base} = atual.base;
		const gasto = Math.round((ps - base) * 1e6) / 1e6; // evita 32,3 - 12,3 = 19,999...
		const degrau = Math.floor(gasto / config.semanal.passo) * config.semanal.passo;
		const r = atual.semanal;
		const feito = r?.semana === rs && r.dia === dia ? r.ultimo : 0;
		if (degrau >= config.semanal.passo && degrau > feito) return {tipo: 'semanal', pct: Math.round(ps), degrau, gasto: Math.round(gasto), semana: rs, dia, gen: atual.base.gen};
	}
}

// O que fica registrado quando o usuário decide (continuar ou parar).
export function resolver(resolvidos, alerta) {
	if (alerta.tipo === 'cinco') return {...resolvidos, cinco: alerta.janela};
	// Decisão de um ponto de partida que já foi refeito não vale.
	if (alerta.gen !== resolvidos.base?.gen) return resolvidos;
	return {...resolvidos, semanal: {semana: alerta.semana, dia: alerta.dia, ultimo: alerta.degrau}};
}
