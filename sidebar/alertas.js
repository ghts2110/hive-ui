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

// `uso` é a linha da statusline: "% da janela de 5h, quando renova, % da
// semana, quando renova" (ver sidebar/uso.js). `resolvidos` guarda o que já
// foi decidido: {cinco: janela que renova em, semanal: {semana, ultimo}}.
// Devolve o alerta que vale agora ({tipo, pct, ...}) ou nada; sem dado da
// janela, nunca alerta.
export function avaliar({uso, config, resolvidos = {}, agora = Date.now() / 1000}) {
	const [p5, r5, ps, rs] = (uso || '').split(' ').map(Number);
	if (config.cinco.ligado && Number.isFinite(p5) && r5 > agora) {
		const gastos = (agora - (r5 - 5 * 3600)) / 60;
		if (p5 > config.cinco.pct && gastos >= 0 && gastos < config.cinco.min && Math.abs((resolvidos.cinco ?? 0) - r5) > 120) return {tipo: 'cinco', pct: Math.round(p5), minutos: Math.round(gastos), janela: r5};
	}
	if (config.semanal.ligado && Number.isFinite(ps) && rs > agora) {
		const degrau = Math.floor(ps / config.semanal.passo) * config.semanal.passo;
		const feito = resolvidos.semanal?.semana === rs ? resolvidos.semanal.ultimo : 0;
		if (degrau >= config.semanal.passo && degrau > feito) return {tipo: 'semanal', pct: Math.round(ps), degrau, semana: rs};
	}
}

// O que fica registrado quando o usuário decide (continuar ou parar).
export function resolver(resolvidos, alerta) {
	if (alerta.tipo === 'cinco') return {...resolvidos, cinco: alerta.janela};
	return {...resolvidos, semanal: {semana: alerta.semana, ultimo: alerta.degrau}};
}
