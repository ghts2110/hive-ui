// Último modelo escolhido por agente, guardado em ~/.cache/hive-ui/modelo.json.
// Falha de leitura ou escrita nunca impede abrir uma conversa.
import {mkdirSync, readFileSync, renameSync, statSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {cache} from './baixar.js';

const arquivo = join(cache, 'modelo.json');
const valido = modelo => typeof modelo === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/\[\]-]{0,199}$/.test(modelo);
// Sem escolha anterior, o Claude abre no mais barato; o Codex não tem alias fixo.
export const modeloBarato = {claude: 'haiku', codex: ''};

// A GUI consulta isso a cada atualização do estado: só relê se o arquivo mudou.
let memo = {};
let marca;
function ler() {
	try {
		const {mtimeMs, size} = statSync(arquivo);
		const atual = `${mtimeMs}:${size}`;
		if (atual !== marca) { memo = JSON.parse(readFileSync(arquivo, 'utf8')) || {}; marca = atual; }
		return memo;
	} catch { memo = {}; marca = undefined; return memo; }
}

// {modelo, aviso}: o lembrado, ou o mais barato (com aviso se havia um lembrado inutilizável).
export function modeloInicial(agente) {
	const guardado = ler()[agente];
	if (guardado === undefined) return {modelo: modeloBarato[agente] ?? '', aviso: ''};
	if (valido(guardado)) return {modelo: guardado, aviso: ''};
	return {modelo: modeloBarato[agente] ?? '', aviso: 'O modelo lembrado não está mais disponível; voltei para o mais barato.'};
}

export function lembrar(agente, modelo) {
	if (!valido(modelo) || !(agente in modeloBarato)) return;
	try {
		const dados = {...ler(), [agente]: modelo};
		mkdirSync(cache, {recursive: true});
		const temporario = `${arquivo}.${process.pid}`;
		writeFileSync(temporario, JSON.stringify(dados));
		renameSync(temporario, arquivo);
	} catch {}
}
