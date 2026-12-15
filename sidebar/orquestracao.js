// Orquestração por repositório. Um orquestrador externo (Opus planeja, Sonnet
// e Haiku executam, Codex revisa) lê a chave `orchestra.codexReview` do
// git config do repositório; o hive só liga e desliga essa chave, então
// `git config orchestra.codexReview true` na mão e o botão da engrenagem são a
// mesma coisa. Nada é guardado fora do .git/config do próprio repositório.
import {execFileSync} from 'node:child_process';

export const chave = 'orchestra.codexReview';

const git = (pasta, ...args) => execFileSync('git', ['-C', pasta, ...args], {encoding: 'utf8', stdio: 'pipe', timeout: 3000}).trim();

// {repo, ligada}: `repo` é a raiz do repositório da pasta (undefined fora de um)
// e `ligada` é o valor efetivo da chave (local, global ou incluído, como o orquestrador a lê), falso quando não existe ou não é booleano.
export function ler(pasta) {
	let repo;
	try { repo = git(pasta, 'rev-parse', '--show-toplevel'); } catch { return {ligada: false}; }
	try { return {repo, ligada: git(repo, 'config', '--type=bool', '--get', chave) === 'true'}; }
	catch { return {repo, ligada: false}; }
}

export function definir(pasta, ligada) {
	if (typeof ligada !== 'boolean') throw new Error('Valor inválido.');
	const {repo} = ler(pasta);
	if (!repo) throw new Error('Esta pasta não está num repositório git.');
	git(repo, 'config', '--local', '--type=bool', chave, String(ligada));
	return {repo, ligada};
}

// Papéis que o orquestrador marca no pane de cada agente (`tmux set -p @papel`).
export const papeis = {planeja: 'Planeja', executa: 'Executa', revisa: 'Revisa', avalia: 'Avalia'};
export const papel = valor => (Object.hasOwn(papeis, valor) ? valor : '');
