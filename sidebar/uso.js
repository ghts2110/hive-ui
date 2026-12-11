// Statusline do Claude Code (ver sidebar/hooks.json): o JSON que ela recebe
// traz o uso do plano (rate_limits, só para assinantes Pro/Max, depois da
// primeira resposta). A % da janela de 5h e quando ela reinicia vão para @uso,
// junto com as da semanal, que o sidebar desenha no símbolo do Claude (ver
// sidebar/anel.js).
// O --settings do hive-ui toma o lugar da statusline do usuário: se ele
// tiver uma, ela roda com a mesma entrada e a saída dela é a que aparece.
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {tmux} from './conversas.js';

const avisar = () => {
	const pid = process.env.HIVE_GUI === '1' ? tmux('show', '-gqv', '@gui_pid') : tmux('display', '-p', '-t', tmux('show', '-qv', '@sidebar'), '#{pane_pid}');
	if (Number.isInteger(Number(pid)) && Number(pid) > 0) process.kill(Number(pid), 'SIGUSR2');
};

let entrada = '';
try {
	entrada = readFileSync(0, 'utf8');
} catch {}
let dados = {};
try {
	dados = JSON.parse(entrada);
} catch {}

// Só grava quando há dado: uma conversa que ainda não teve resposta não apaga
// o que outra já sabe. O uso é da conta, então vale para todas. Uma conversa
// parada reroda a statusline (cache vencido, troca de modo) com o dado da
// última resposta dela: só vale um dado mais novo, de uma janela de 5h
// posterior ou, na mesma janela, com % maior (ela só sobe), ou a mesma % com
// a semanal maior ou que ainda não estava lá.
const janela = dados.rate_limits?.five_hour;
const semana = dados.rate_limits?.seven_day;
if (Number.isFinite(janela?.used_percentage) && Number.isFinite(janela?.resets_at)) {
	try {
		let uso = `${janela.used_percentage} ${janela.resets_at}`;
		if (Number.isFinite(semana?.used_percentage) && Number.isFinite(semana?.resets_at)) uso += ` ${semana.used_percentage} ${semana.resets_at}`;
		const [usado, reinicia, usadoSemana] = tmux('show', process.env.HIVE_GUI === '1' ? '-gqv' : '-qv', '@uso').split(' ').map(Number);
		const mesma = reinicia === janela.resets_at;
		const semanaSubiu = Number.isFinite(semana?.used_percentage) && !(usadoSemana >= semana.used_percentage);
		const novo = !(reinicia >= janela.resets_at) || (mesma && janela.used_percentage > usado) || (mesma && janela.used_percentage === usado && semanaSubiu);
		if (novo) {
			tmux('set', process.env.HIVE_GUI === '1' ? '-gq' : '-q', '@uso', uso);
			avisar();
		}
	} catch {}
}

const pane = process.env.TMUX_PANE;
if (pane && dados.model?.display_name) {
	try {
		tmux('set', '-p', '-t', pane, '@modelo', dados.model.display_name);
	} catch {}
}

// A statusline que valeria sem o hive-ui, na ordem de precedência do Claude
// Code: a local e a do projeto, depois a do usuário. Com disableAllHooks, o
// Claude Code não a rodaria; a saída só aparece se ela terminar bem.
const projeto = dados.workspace?.project_dir ?? dados.cwd ?? process.cwd();
const configuracoes = [
	join(projeto, '.claude', 'settings.local.json'),
	join(projeto, '.claude', 'settings.json'),
	join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json'),
];
const lidas = configuracoes.map(arquivo => {
	try {
		return JSON.parse(readFileSync(arquivo, 'utf8'));
	} catch {
		return {};
	}
});
const comando = lidas.find(c => c.statusLine?.command)?.statusLine.command;
if (comando && !lidas.some(c => c.disableAllHooks === true)) {
	const {status} = spawnSync(comando, {shell: true, input: entrada, stdio: ['pipe', 'inherit', 'ignore'], timeout: 5000});
	process.exitCode = status ?? 1;
}
