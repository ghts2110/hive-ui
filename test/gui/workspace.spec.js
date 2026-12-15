import {test, expect} from '@playwright/test';
import {_electron as electron} from 'playwright';
import {spawn, execFileSync} from 'node:child_process';
import {mkdtemp, mkdir, writeFile, readFile, rm, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {once} from 'node:events';

let servidor;
let pasta;
let link;
let origin;
let key;
const root = resolve(import.meta.dirname, '../..');

test.beforeAll(async () => {
	pasta = await realpath(await mkdtemp(join(tmpdir(), 'hive-gui-test-')));
	await mkdir(join(pasta, 'bin'));
	const fake = `#!${process.execPath}
if (process.argv[2] === '--version') { console.log('9.8.7'); process.exit(); }
if (process.argv[2] === 'auth') { console.log(JSON.stringify({subscriptionType:'pro'})); process.exit(); }
if (process.argv[2] === 'app-server') {
 let rest=''; process.stdin.on('data', data => { rest+=data; let i; while((i=rest.indexOf('\\n'))>=0){const line=rest.slice(0,i);rest=rest.slice(i+1);try{const m=JSON.parse(line);console.log(JSON.stringify({id:m.id,result:m.method==='account/read'?{account:{type:'chatgpt',planType:'plus'}}:{rateLimits:{primary:{windowDurationMins:300,usedPercent:23,resetsAt:1999999999}}}}));}catch{}}});
} else {
 require(${JSON.stringify(join(root, 'test/agente-modelo.cjs'))});
}
`;
	for (const agent of ['claude', 'codex']) await writeFile(join(pasta, 'bin', agent), fake, {mode: 0o755});
	servidor = spawn(process.execPath, [join(root, 'gui/server.js')], {cwd: pasta, env: {...process.env, XDG_CACHE_HOME: join(pasta, 'cache'), PATH: `${join(pasta, 'bin')}:${process.env.PATH}`, HIVE_GUI_NO_OPEN: '1', HIVE_GUI_PORT: '0'}, stdio: ['ignore', 'pipe', 'pipe']});
	let stdout = ''; let stderr = '';
	servidor.stderr.on('data', data => { stderr += data; });
	link = await new Promise((resolve, reject) => {
		const timeout = setTimeout(() => reject(new Error(`Servidor não iniciou: ${stderr}`)), 15000);
		servidor.once('exit', code => { clearTimeout(timeout); reject(new Error(`Servidor saiu: ${code} ${stderr}`)); });
		servidor.stdout.on('data', data => { stdout += data; const url = stdout.match(/http:\/\/127\.0\.0\.1:\d+\/#\w+/)?.[0]; if (url) { clearTimeout(timeout); resolve(url); } });
	});
	origin = new URL(link).origin; key = new URL(link).hash.slice(1);
});
test.afterAll(async () => {
	if (servidor && servidor.exitCode === null) { const ended = once(servidor, 'exit'); servidor.kill('SIGTERM'); await ended; }
	if (pasta) await rm(pasta, {recursive: true, force: true});
});

test('interface gráfica conecta agentes, preserva rascunho e troca modelos', async ({page}) => {
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	await page.goto(link);
	await expect(page.getByText('Conectado localmente')).toBeVisible();
	await expect(page.getByRole('heading', {name: 'Nenhuma conversa aberta'})).toBeVisible();
	await expect(page.locator('#usage')).toContainText('Claude Code');
	await page.getByRole('button', {name: 'Nova conversa', exact: true}).first().click();
	await expect(page.getByRole('dialog')).toBeVisible();
	await expect(page.getByLabel('Pasta do projeto', {exact: true})).toHaveValue(pasta);
	await page.getByRole('button', {name: 'Iniciar conversa'}).click();
	await expect(page.locator('#agent-name')).toHaveText('Claude Code');
	await expect(page.locator('#terminal .xterm-screen')).toContainText('AGENTE DE TESTE');
	await page.locator('.xterm-helper-textarea').focus(); await page.keyboard.type('rascunho-preservado');
	await expect(page.locator('#terminal .xterm-screen')).toContainText('rascunho-preservado');
	await page.getByRole('button', {name: 'Nova conversa', exact: true}).first().click();
	await page.locator('.agent-choice.codex').click();
	await page.getByRole('button', {name: 'Iniciar conversa'}).click();
	await expect(page.locator('#agent-name')).toHaveText('Codex');
	await expect(page.locator('.conversation-card')).toHaveCount(2);
	await page.locator('.conversation-card').first().click();
	await expect(page.locator('#agent-name')).toHaveText('Claude Code');
	await expect(page.locator('#terminal .xterm-screen')).toContainText('rascunho-preservado');
	await page.getByRole('button', {name: /MODELO/}).click();
	await page.getByRole('radio', {name: /Sonnet/}).check();
	await page.getByRole('button', {name: 'Trocar modelo', exact: true}).click();
	await expect(page.locator('#model-dialog')).not.toBeVisible({timeout: 20000});
	await expect(page.locator('#model-name')).toHaveText('Sonnet 5.5');
	await expect(page.locator('#terminal .xterm-screen')).toContainText('rascunho-preservado');
	await expect(page.locator('.conversation-card')).toHaveCount(2);
	for (const indice of [0, 1]) {
		await page.locator('.conversation-card').nth(indice).click();
		const agente = indice === 0 ? 'Claude Code' : 'Codex';
		await expect(page.locator('#agent-name')).toHaveText(agente);
		if (indice === 1) {
			await page.locator('.xterm-helper-textarea').focus();
			await page.keyboard.type('rascunho-codex');
			await page.getByRole('button', {name: /MODELO/}).click();
			await page.locator('#custom-model').fill('gpt-6-astra');
			await page.getByRole('button', {name: 'Trocar modelo', exact: true}).click();
			await expect(page.locator('#model-dialog')).not.toBeVisible({timeout: 20000});
			await expect(page.locator('#model-name')).toHaveText('gpt-6-astra');
		}
		const modelo = await page.locator('#model-name').textContent();
		const panesAntes = execFileSync('tmux', ['-L', `hive-gui-${servidor.pid}`, 'list-panes', '-a', '-F', '#{pane_id} #{pane_pid} #{pane_current_path}'], {encoding: 'utf8'});
		await page.getByRole('button', {name: /MODELO/}).click();
		await page.locator('#custom-model').fill('indisponivel');
		await page.getByRole('button', {name: 'Trocar modelo', exact: true}).click();
		await expect(page.locator('#model-error')).toContainText('inválido ou indisponível', {timeout: 20000});
		await page.keyboard.press('Escape');
		await expect(page.locator('#model-name')).toHaveText(modelo);
		await expect(page.locator('#terminal .xterm-screen')).toContainText(indice === 0 ? 'rascunho-preservado' : 'rascunho-codex');
		await expect(page.locator('.conversation-card')).toHaveCount(2);
		expect(execFileSync('tmux', ['-L', `hive-gui-${servidor.pid}`, 'list-panes', '-a', '-F', '#{pane_id} #{pane_pid} #{pane_current_path}'], {encoding: 'utf8'})).toBe(panesAntes);
	}
	await page.locator('.conversation-card').first().click();
	await page.getByRole('button', {name: 'Nova conversa', exact: true}).first().click();
	await page.keyboard.press('Escape');
	await fetch(`${origin}/api/conversations`, {method: 'POST', headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'}, body: JSON.stringify({agente: 'claude', pasta})});
	await expect(page.locator('.conversation-card')).toHaveCount(3);
	// Atalhos com o foco no terminal: trocam de conversa sem enviar nada ao agente.
	const ativa = () => page.locator('.conversation-card').evaluateAll(cards => cards.findIndex(card => card.classList.contains('active')));
	await page.locator('.xterm-helper-textarea').focus();
	const inicio = await ativa();
	await page.keyboard.press('Alt+ArrowDown');
	await expect.poll(ativa).toBe((inicio + 1) % 3);
	await page.keyboard.press('Alt+ArrowUp');
	await expect.poll(ativa).toBe(inicio);
	await page.keyboard.press('Alt+ArrowUp');
	await expect.poll(ativa).toBe((inicio + 2) % 3);
	await page.keyboard.press('Alt+ArrowDown');
	await expect.poll(ativa).toBe(inicio);
	await page.keyboard.press('Alt+KeyW');
	await expect(page.getByRole('heading', {name: 'Encerrar esta conversa?'})).toBeVisible();
	await page.getByRole('button', {name: 'Manter aberta'}).click();
	await expect(page.locator('.conversation-card')).toHaveCount(3);
	await page.keyboard.press('Alt+KeyT');
	await page.keyboard.press('Enter');
	await expect(page.locator('.conversation-card')).toHaveCount(4);
	await expect.poll(ativa).toBe(3);
	await page.keyboard.press('Alt+KeyW');
	await page.keyboard.press('Enter');
	await expect(page.locator('.conversation-card')).toHaveCount(3);
	await page.locator('.conversation-card').last().click();
	await expect.poll(ativa).toBe(2);
	await page.getByRole('button', {name: 'Fechar conversa', exact: true}).click();
	await expect(page.getByRole('heading', {name: 'Encerrar esta conversa?'})).toBeVisible();
	await page.getByRole('button', {name: 'Manter aberta'}).click();
	await expect(page.locator('.conversation-card')).toHaveCount(3);
	await page.getByRole('button', {name: 'Fechar conversa', exact: true}).click();
	await page.getByRole('button', {name: 'Encerrar conversa', exact: true}).click();
	await expect.poll(async () => (await (await fetch(`${origin}/api/state`, {headers: {Authorization: `Bearer ${key}`}})).json()).conversas.length).toBe(2);
	await expect(page.locator('.conversation-card')).toHaveCount(2);
	expect(execFileSync('tmux', ['-L', `hive-gui-${servidor.pid}`, 'list-sessions', '-F', '#{session_name}'], {encoding: 'utf8'}).match(/conversa-/g)).toHaveLength(2);
	await page.getByRole('searchbox', {name: 'Buscar conversa'}).fill('não existe');
	await expect(page.getByText('Nenhuma conversa encontrada.')).toBeVisible();
	await page.getByRole('searchbox', {name: 'Buscar conversa'}).fill('');
	await page.reload();
	await expect(page.locator('.conversation-card')).toHaveCount(2);
	await page.setViewportSize({width: 800, height: 640});
	await expect(page.getByRole('button', {name: /MODELO/})).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
	expect(errors).toEqual([]);
});

test('terminal cabe na área visível e envia as dimensões corretas ao redimensionar', async ({page}) => {
	// Isola a renderização das repinturas assíncronas do tmux.
	await page.routeWebSocket('**/terminal?**', () => {});
	await page.addInitScript(() => {
		const send = WebSocket.prototype.send;
		WebSocket.prototype.send = function (data) {
			try {
				const message = JSON.parse(data);
				if (message.tipo === 'tamanho') window.ultimoTamanho = message;
			} catch {}
			return send.call(this, data);
		};
	});
	await page.goto(link);
	await expect(page.locator('.conversation-card')).toHaveCount(2);
	await page.locator('.conversation-card').first().click();

	async function verificarDimensoes() {
		await expect.poll(() => page.evaluate(() => {
			const host = document.getElementById('terminal').getBoundingClientRect();
			const screen = document.querySelector('.xterm-screen')?.getBoundingClientRect();
			const section = document.getElementById('terminal-section').getBoundingClientRect();
			const size = window.ultimoTamanho;
			if (!screen || !size) return ['aguardando terminal'];
			return Object.entries({
				conteudo: screen.width > 0 && screen.height > 0,
				largura: screen.left >= host.left && screen.right <= host.right + 0.5,
				altura: screen.top >= host.top && screen.bottom <= host.bottom + 0.5,
				secao: host.bottom <= section.bottom && section.bottom <= innerHeight,
				janela: document.documentElement.scrollHeight <= innerHeight,
				dimensoes: size.colunas === terminal.cols && size.linhas === terminal.rows,
			}).filter(([, ok]) => !ok).map(([name]) => `${name}: ${innerWidth}x${innerHeight}, tela=${screen.width}x${screen.height}, area=${host.width}x${host.height}`);
		})).toEqual([]);
		await page.locator('.xterm-helper-textarea').focus();
		// Desenha na última célula para verificar também a linha inferior e o cursor.
		await page.evaluate(() => new Promise(resolve => {
			terminal.write(`\x1b[${terminal.rows};1HULTIMA LINHA\x1b[${terminal.rows};${terminal.cols}H`, resolve);
		}));
		await expect(page.locator('.xterm-rows > div').last()).toContainText('ULTIMA LINHA');
		await expect.poll(() => page.evaluate(() => {
			const cursor = document.querySelector('.xterm-cursor')?.getBoundingClientRect();
			const host = document.getElementById('terminal').getBoundingClientRect();
			return Boolean(cursor && cursor.bottom <= host.bottom + 0.5 && cursor.right <= host.right + 0.5);
		})).toBe(true);
	}

	for (const viewport of [{width: 1440, height: 960}, {width: 1024, height: 600}, {width: 800, height: 480}, {width: 640, height: 420}, {width: 1600, height: 900}]) {
		await page.setViewportSize(viewport);
		await verificarDimensoes();
		await page.locator('#toggle-sidebar').click();
		await verificarDimensoes();
		await page.locator('#toggle-sidebar').click();
		await page.locator('.conversation-card').nth(1).click();
		await expect(page.locator('#agent-name')).toHaveText('Codex');
		await verificarDimensoes();
		await page.locator('.conversation-card').first().click();
		await expect(page.locator('#agent-name')).toHaveText('Claude Code');
		await verificarDimensoes();
	}
});

test('protege comandos locais e rejeita parâmetros inválidos', async ({request, page}) => {
	expect((await request.get(`${origin}/api/state`)).status()).toBe(401);
	expect((await request.post(`${origin}/api/conversations`, {headers: {Authorization: `Bearer ${key}`}, data: {agente: 'shell'}})).status()).toBe(400);
	expect((await request.post(`${origin}/api/conversations`, {headers: {Authorization: `Bearer ${key}`}, data: {agente: 'claude', modelo: 'opus; touch /tmp/invalido'}})).status()).toBe(400);
	expect((await request.get(`${origin}/api/state`, {headers: {Authorization: `Bearer ${key}`, Origin: 'https://outro-site.example'}})).status()).toBe(403);
	await page.goto(link);
	await expect(page.getByText('Conectado localmente')).toBeVisible();
	await page.getByRole('button', {name: 'Nova conversa', exact: true}).first().click();
	await page.getByLabel('Pasta do projeto', {exact: true}).fill('/pasta-que-nao-existe-hive');
	await page.getByRole('button', {name: 'Iniciar conversa'}).click();
	await expect(page.getByRole('alert').filter({hasText: /pasta existente/})).toBeVisible();
});

test('hooks atualizam status, modelo e uso; sair do agente encerra somente sua conversa', async ({page}) => {
	await page.goto(link);
	await expect(page.locator('.conversation-card')).toHaveCount(2);
	await page.locator('.conversation-card').first().click();
	const socket = `hive-gui-${servidor.pid}`;
	const pane = execFileSync('tmux', ['-L', socket, 'list-panes', '-t', '=conversa-1', '-F', '#{pane_id}'], {encoding: 'utf8'}).trim();
	const socketPath = execFileSync('tmux', ['-L', socket, 'display-message', '-p', '#{socket_path}'], {encoding: 'utf8'}).trim();
	const env = {...process.env, TMUX: `${socketPath},0,1`, TMUX_PANE: pane, HIVE_GUI: '1'};
	execFileSync(process.execPath, [join(root, 'sidebar/status.js'), 'trabalhando'], {env, input: JSON.stringify({hook_event_name: 'UserPromptSubmit', prompt: 'Organiza o projeto'})});
	expect(execFileSync('tmux', ['-L', socket, 'show-options', '-pqv', '-t', pane, '@status'], {encoding: 'utf8'}).trim()).toBe('trabalhando');
	await expect(page.locator('#agent-status')).toHaveText('Trabalhando');
	await expect(page.locator('.conversation-card').first()).toContainText('Organiza o projeto');
	await expect.poll(async () => (await (await fetch(`${origin}/api/state`, {headers: {Authorization: `Bearer ${key}`}})).json()).conversas.find(c => c.id === 'conversa-1').enviadas).toBe(1);
	execFileSync(process.execPath, [join(root, 'sidebar/uso.js')], {env, input: JSON.stringify({model: {display_name: 'Sonnet (teste)'}, rate_limits: {five_hour: {used_percentage: 12, resets_at: 1999999999}}, cost: {total_lines_added: 9, total_lines_removed: 2}})});
	expect(execFileSync('tmux', ['-L', socket, 'show-options', '-pqv', '-t', pane, '@modelo'], {encoding: 'utf8'}).trim()).toBe('Sonnet (teste)');
	await expect(page.locator('#model-name')).toHaveText('Sonnet (teste)');
	await expect(page.locator('#usage')).toContainText('12% / 5h');
	const claudeUso = page.locator('.usage-row.claude .usage-trigger');
	const claudeTip = page.locator('.usage-row.claude .usage-tip');
	await expect(claudeTip).toBeHidden();
	await claudeUso.hover();
	await expect(claudeTip).toContainText('Renova');
	await expect(claudeTip).toContainText('não a cobrança da assinatura');
	await page.mouse.move(600, 300);
	await expect(claudeTip).toBeHidden();
	await claudeUso.click();
	await expect(claudeUso).toHaveAttribute('aria-expanded', 'true');
	await page.keyboard.press('Escape');
	await expect(claudeUso).toHaveAttribute('aria-expanded', 'false');
	await page.mouse.move(600, 300);
	await claudeUso.blur();
	await expect(claudeTip).toBeHidden();
	await expect(page.locator('.conversation-card').first()).not.toContainText('+9');
	execFileSync(process.execPath, [join(root, 'sidebar/status.js'), 'pronto'], {env, input: '{}'});
	await expect(page.locator('#agent-status')).toHaveText('Pronto');
	await page.locator('.xterm-helper-textarea').focus();
	await page.keyboard.press('Control+d');
	await expect(page.locator('.conversation-card')).toHaveCount(1);
	await expect(page.locator('#agent-name')).toHaveText('Codex');
});

test('a interface abre em uma janela própria e o terminal funciona nela', async () => {
	const ambiente = {...process.env};
	delete ambiente.ELECTRON_RUN_AS_NODE;
	const aplicativo = await electron.launch({args: [join(root, 'gui/window.cjs'), link], env: ambiente});
	try {
		const janela = await aplicativo.firstWindow();
		await expect(janela).toHaveTitle('Hive · seu espaço de trabalho');
		await expect(janela.getByText('Conectado localmente')).toBeVisible();
		expect(await aplicativo.evaluate(({BrowserWindow}) => {
			const janela = BrowserWindow.getAllWindows()[0];
			const preferencias = janela.webContents.getLastWebPreferences();
			return {titulo: janela.getTitle(), node: preferencias.nodeIntegration, sandbox: preferencias.sandbox};
		})).toEqual({titulo: 'Hive', node: false, sandbox: true});
		await janela.getByRole('button', {name: 'Nova conversa', exact: true}).first().click();
		await janela.locator('.agent-choice.claude').click();
		await janela.getByRole('button', {name: 'Iniciar conversa'}).click();
		await expect(janela.locator('#agent-name')).toHaveText('Claude Code');
		await expect(janela.locator('#terminal .xterm-screen')).toContainText('AGENTE DE TESTE');
		await janela.locator('.xterm-helper-textarea').focus();
		await janela.keyboard.type('janela-local-funcionando');
		await expect(janela.locator('#terminal .xterm-screen')).toContainText('janela-local-funcionando');
	} finally { await aplicativo.close(); }
});

test('imagem colada ou solta no terminal chega ao agente como caminho de arquivo', async ({page, request}) => {
	const auth = {Authorization: `Bearer ${key}`};
	expect((await request.post(`${origin}/api/image`, {headers: auth, data: Buffer.from('não é imagem')})).status()).toBe(400);
	expect((await request.post(`${origin}/api/image`, {data: Buffer.from('x')})).status()).toBe(401);
	await page.goto(link);
	await expect(page.getByText('Conectado localmente')).toBeVisible();
	await page.getByRole('button', {name: 'Nova conversa', exact: true}).first().click();
	await page.getByRole('button', {name: 'Iniciar conversa'}).click();
	await expect(page.locator('#terminal .xterm-screen')).toContainText('AGENTE DE TESTE');
	const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
	const enviar = tipo => page.evaluate(([tipo, bytes]) => {
		const dados = new DataTransfer(); dados.items.add(new File([new Uint8Array(bytes)], 'captura.png', {type: 'image/png'}));
		if (tipo === 'paste') document.querySelector('.xterm-helper-textarea').dispatchEvent(new ClipboardEvent('paste', {clipboardData: dados, bubbles: true, cancelable: true}));
		else document.querySelector('#terminal').dispatchEvent(new DragEvent('drop', {dataTransfer: dados, bubbles: true, cancelable: true}));
	}, [tipo, png]);
	await enviar('paste');
	await expect(page.locator('#toast')).toHaveText('Imagem enviada ao agente.');
	await expect(page.locator('#terminal .xterm-screen')).toContainText(/imagem-\d+-\w+\.png/);
	await enviar('drop');
	await expect(page.locator('#terminal .xterm-screen')).toContainText(/\.png\s+\S*imagem-\d+-\w+\.png/);
});

test('engrenagem liga a orquestração no repositório e o fluxo mostra os agentes do orquestrador', async ({page}) => {
	const tmux = (...args) => execFileSync('tmux', ['-L', `hive-gui-${servidor.pid}`, ...args], {encoding: 'utf8'}).trim();
	execFileSync('git', ['-C', pasta, 'init', '-q']);
	const chaveGit = () => { try { return execFileSync('git', ['-C', pasta, 'config', '--get', 'orchestra.codexReview'], {encoding: 'utf8'}).trim(); } catch { return ''; } };
	await fetch(`${origin}/api/conversations`, {method: 'POST', headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'}, body: JSON.stringify({agente: 'claude', pasta})});
	await page.goto(link);
	await expect(page.locator('.conversation-card').first()).toBeVisible();
	const antes = await page.locator('.conversation-card').count();
	await expect(page.locator('#flow')).toBeHidden();
	// Engrenagem no rodapé do sidebar: liga e desliga a chave do repositório.
	await page.getByRole('button', {name: 'Configurações', exact: true}).click();
	const chave = page.getByRole('switch', {name: 'Orquestração de agentes'});
	await expect(chave).toHaveAttribute('aria-checked', 'false');
	await expect(page.locator('#settings-repo')).toHaveText(pasta);
	await chave.click();
	await expect(chave).toHaveAttribute('aria-checked', 'true');
	expect(chaveGit()).toBe('true');
	await chave.click();
	await expect(chave).toHaveAttribute('aria-checked', 'false');
	expect(chaveGit()).toBe('false');
	// Mudada na mão com git config, a interface acompanha.
	execFileSync('git', ['-C', pasta, 'config', 'orchestra.codexReview', 'true']);
	await expect(chave).toHaveAttribute('aria-checked', 'true', {timeout: 8000});
	await page.keyboard.press('Escape');
	// Agentes que um orquestrador abre por fora entram na lista, com papel e quem delegou a quem.
	const cmd = ['sh', '-c', 'sleep 600'];
	const abrir = (nome, ia, papel, de = '', titulo = `Agente ${papel}`) => {
		const pane = tmux('new-session', '-d', '-s', nome, '-c', pasta, '-P', '-F', '#{pane_id}', '--', ...cmd);
		for (const [opcao, valor] of Object.entries({'@conversa': '90', '@ia': ia, '@papel': papel, '@de': de, '@status': 'trabalhando', '@desde': String(Math.floor(Date.now() / 1000)), '@titulo': titulo, '@modelo': ia === 'codex' ? 'gpt-6-astra' : 'Opus 5.5'})) if (valor) tmux('set', '-p', '-t', pane, opcao, valor);
		return pane;
	};
	const planejador = abrir('orq-planeja', 'claude', 'planeja');
	const executor = abrir('orq-executa', 'claude', 'executa', planejador);
	// Outra conversa aberta antes do revisor: o card dele fica sob o executor, não sob ela.
	await expect(page.locator('.conversation-card', {hasText: 'Agente executa'})).toHaveCount(1);
	abrir('orq-outra', 'claude', '', '', 'Outra conversa');
	await expect(page.locator('.conversation-card', {hasText: 'Outra conversa'})).toHaveCount(1);
	abrir('orq-revisa', 'codex', 'revisa', executor);
	const cards = () => page.locator('.conversation-card').evaluateAll(els => els.map(e => `${e.querySelector('.conversation-title').textContent}${e.classList.contains('child') ? ` (nível ${e.style.getPropertyValue('--nivel')})` : ''}`).filter(t => /^(Agente|Outra)/.test(t)).join(' | '));
	await expect.poll(cards).toContain('Agente planeja | Agente executa (nível 1) | Agente revisa (nível 2)');
	expect(await cards()).toContain('Outra conversa');
	expect(await cards()).not.toContain('Outra conversa (nível');
	if (process.env.HIVE_SHOT_LISTA) await page.locator('.sidebar').screenshot({path: process.env.HIVE_SHOT_LISTA});
	// Alt+↓ segue a ordem da tela: do executor vai para o revisor, não para a outra conversa.
	await page.locator('.conversation-card', {hasText: 'Agente executa'}).click();
	await expect(page.locator('.conversation-card.active')).toContainText('Agente executa');
	await page.keyboard.press('Alt+ArrowDown');
	await expect(page.locator('.conversation-card.active')).toContainText('Agente revisa');
	// Com a busca ativa, só passa pelas conversas à vista: do revisor volta ao planejador.
	await page.locator('#search').fill('Agente');
	await page.locator('.conversation-card', {hasText: 'Agente revisa'}).focus();
	await page.keyboard.press('Alt+ArrowDown');
	await expect(page.locator('.conversation-card.active')).toContainText('Agente planeja');
	await page.locator('#search').fill('');
	await page.locator('.conversation-card').filter({hasNotText: /Agente|Outra conversa/}).first().click();
	// A conversa comum segue ativa: o painel pertence à orquestração e só aparece nela.
	await expect(page.locator('.conversation-card', {hasText: 'Agente planeja'})).toHaveCount(1);
	await expect(page.locator('#flow')).toBeHidden();
	await page.locator('.conversation-card', {hasText: 'Agente planeja'}).click();
	await expect(page.locator('#flow')).toBeVisible();
	await expect(page.locator('.flow-node')).toHaveCount(3);
	await expect(page.locator('#flow-state')).toHaveCount(0);
	await expect.poll(async () => (await page.locator('.role-chip').allTextContents()).sort()).toEqual(['Executa', 'Planeja', 'Revisa']);
	await expect(page.locator('.flow-col')).toHaveCount(3);
	// Eval: coluna própria depois de Revisa, mesmo delegada pelo executor; some junto com o agente.
	abrir('orq-avalia', 'claude', 'avalia', executor, 'Eval pass^3 · 2/3');
	await expect(page.locator('.flow-col')).toHaveCount(4);
	await expect(page.locator('.flow-col').nth(3)).toContainText('Eval pass^3 · 2/3');
	await expect(page.locator('.flow-link')).toHaveCount(3);
	if (process.env.HIVE_SHOT_AVALIA) await page.screenshot({path: process.env.HIVE_SHOT_AVALIA});
	tmux('kill-session', '-t', '=orq-avalia');
	await expect(page.locator('.flow-col')).toHaveCount(3);
	// O Codex marcado na mão fica com o título padrão do pane: vale o @titulo do orquestrador.
	await expect(page.locator('.conversation-card', {hasText: 'Agente revisa'})).toHaveCount(1);
	await page.locator('.flow-node', {hasText: 'Revisa'}).click();
	await expect(page.locator('#agent-name')).toHaveText('Codex');
	await expect(page.locator('.flow-node.active')).toContainText('Revisa');
	// Altura: mínimo = um card inteiro, máximo = a coluna mais alta (aqui, uma só); nunca corta card nem sobra espaço.
	const trilha = page.locator('#flow-track');
	const borda = await page.locator('#flow-resize').boundingBox();
	const card = Math.max(...await page.locator('.flow-node').evaluateAll(els => els.map(e => e.getBoundingClientRect().height)));
	await page.mouse.move(borda.x + borda.width / 2, borda.y + borda.height / 2); await page.mouse.down();
	await page.mouse.move(borda.x + borda.width / 2, borda.y + borda.height / 2 - 200, {steps: 5}); await page.mouse.up();
	expect(Math.abs((await trilha.boundingBox()).height - card)).toBeLessThan(5);
	const b2 = await page.locator('#flow-resize').boundingBox();
	await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2); await page.mouse.down();
	await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2 + 300, {steps: 5}); await page.mouse.up();
	expect((await trilha.boundingBox()).height).toBeLessThan(card + 8);
	// Card e seta centralizados no mesmo eixo horizontal.
	const centros = await page.locator('.flow-node, .flow-link').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }));
	expect(Math.max(...centros) - Math.min(...centros)).toBeLessThan(2);
	await page.screenshot({path: process.env.HIVE_SHOT || 'test-results/orquestracao.png'});
	await page.locator('#flow-close').click();
	await expect(page.locator('#flow')).toBeHidden();
	await page.locator('#settings').click(); await expect(page.locator('#flow')).toBeVisible(); await page.keyboard.press('Escape');
	// Voltar para uma conversa comum: o painel da orquestração some, mesmo com ela aberta antes.
	await page.locator('.conversation-card').filter({hasNotText: /Agente|Outra conversa/}).first().click();
	await expect(page.locator('#flow')).toBeHidden();
	await page.screenshot({path: process.env.HIVE_SHOT2 || 'test-results/conversa-comum.png'});
	for (const nome of ['orq-planeja', 'orq-executa', 'orq-outra', 'orq-revisa']) tmux('kill-session', '-t', `=${nome}`);
	await expect(page.locator('#flow')).toBeHidden();
	await expect(page.locator('.conversation-card')).toHaveCount(antes);
	execFileSync('git', ['-C', pasta, 'config', '--unset', 'orchestra.codexReview']);
});

test('alerta de gasto pausa o agente e deixa continuar ou parar', async ({page}) => {
	const tmux = (...args) => execFileSync('tmux', ['-L', `hive-gui-${servidor.pid}`, ...args], {encoding: 'utf8'}).trim();
	const api = (caminho, dados) => fetch(`${origin}/api/${caminho}`, {method: 'POST', headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'}, body: JSON.stringify(dados)});
	await api('conversations', {agente: 'claude', pasta});
	await page.goto(link);
	await expect(page.locator('.conversation-card').first()).toBeVisible();
	const pane = tmux('list-panes', '-a', '-F', '#{pane_id} #{@ia}').split('\n').find(l => l.endsWith('claude')).split(' ')[0];
	tmux('set', '-p', '-t', pane, '@status', 'trabalhando');
	const parados = () => {
		const raiz = tmux('display', '-p', '-t', pane, '#{pane_pid}');
		return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,stat='], {encoding: 'utf8'}).split('\n').map(l => l.trim().split(/\s+/)).filter(([, ppid, stat]) => ppid === raiz && stat?.startsWith('T')).length;
	};
	const uso = (pct, janela) => tmux('set', '-g', '@uso', `${pct} ${janela} 0 ${Math.floor(Date.now() / 1000) + 86400}`);
	const janela = Math.floor(Date.now() / 1000) + 3 * 3600;
	// Desligado por padrão: gastar muito não alerta.
	uso(80, janela);
	await page.waitForTimeout(1500);
	await expect(page.locator('#alert-dialog')).toBeHidden();
	await page.getByRole('button', {name: 'Configurações', exact: true}).click();
	await page.getByRole('tab', {name: 'Alertas de gasto'}).click();
	// Os limites se ajustam arrastando o slider; o valor vale ao soltar.
	const slider = page.locator('.alert-agent.claude').getByRole('slider', {name: 'Em menos de'});
	const caixa = await slider.boundingBox();
	await page.mouse.click(caixa.x + caixa.width * 0.75, caixa.y + caixa.height / 2);
	const salvo = async () => { try { return JSON.parse(await readFile(join(pasta, 'cache/hive-ui/alertas.json'), 'utf8')).claude?.cinco?.min; } catch { return undefined; } };
	await expect.poll(salvo).toBeGreaterThan(200);
	await expect(page.locator('.alert-agent.claude .slider-value').nth(1)).toHaveText(/^\dh\d\d$/);
	// Volta ao padrão (2h30): o alerta abaixo espera "80% em 2h00" dentro da janela.
	await slider.fill('150');
	await expect.poll(salvo).toBe(150);
	await page.getByRole('switch', {name: 'Alerta da janela de 5h, Claude Code'}).click();
	await expect(page.locator('#alert-dialog')).toBeVisible({timeout: 8000});
	await expect(page.locator('#alert-title')).toContainText('Você já gastou 80% da janela de 5h em 2h00');
	if (process.env.HIVE_SHOT_ALERTA) await page.screenshot({path: process.env.HIVE_SHOT_ALERTA});
	await expect.poll(parados).toBeGreaterThan(0);
	await page.getByRole('button', {name: 'Continuar'}).click();
	await expect(page.locator('#alert-dialog')).toBeHidden();
	await expect.poll(parados).toBe(0);
	// Depois de continuar, não pergunta de novo na mesma janela; renovada, pergunta.
	uso(90, janela);
	await page.waitForTimeout(1500);
	await expect(page.locator('#alert-dialog')).toBeHidden();
	uso(70, janela + 600);
	await page.waitForTimeout(1500);
	await expect(page.locator('#alert-dialog')).toBeVisible();
	await page.getByRole('button', {name: 'Parar'}).click();
	await expect(page.locator('#alert-dialog')).toBeHidden();
	await expect.poll(parados).toBe(0);
	await api('action', {acao: 'alertas', agente: 'claude', valor: {}});
});
