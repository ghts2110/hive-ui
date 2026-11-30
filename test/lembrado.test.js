import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

// O cache vem de XDG_CACHE_HOME na importação: cada caso roda num processo próprio.
const rodar = (cache, codigo) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
	`import * as l from ${JSON.stringify(new URL('../sidebar/lembrado.js', import.meta.url).href)}; ${codigo}`],
	{env: {...process.env, XDG_CACHE_HOME: cache}, encoding: 'utf8'}));

test('sem escolha anterior o Claude abre no Haiku e o Codex sem modelo', () => {
	const cache = mkdtempSync(join(tmpdir(), 'hive-lembrado-'));
	assert.deepEqual(rodar(cache, 'console.log(JSON.stringify([l.modeloInicial("claude"), l.modeloInicial("codex")]))'),
		[{modelo: 'haiku', aviso: ''}, {modelo: '', aviso: ''}]);
});

test('lembra a escolha por agente, inclusive depois de reabrir', () => {
	const cache = mkdtempSync(join(tmpdir(), 'hive-lembrado-'));
	rodar(cache, 'l.lembrar("claude", "sonnet"); l.lembrar("codex", "gpt-6"); console.log("null")');
	assert.deepEqual(rodar(cache, 'console.log(JSON.stringify([l.modeloInicial("claude").modelo, l.modeloInicial("codex").modelo]))'), ['sonnet', 'gpt-6']);
});

test('arquivo ilegível ou modelo inválido volta ao mais barato sem falhar', () => {
	const cache = mkdtempSync(join(tmpdir(), 'hive-lembrado-'));
	mkdirSync(join(cache, 'hive-ui'));
	writeFileSync(join(cache, 'hive-ui', 'modelo.json'), '{quebrado');
	assert.equal(rodar(cache, 'console.log(JSON.stringify(l.modeloInicial("claude")))').modelo, 'haiku');
	writeFileSync(join(cache, 'hive-ui', 'modelo.json'), '{"claude":"--ruim"}');
	const r = rodar(cache, 'console.log(JSON.stringify(l.modeloInicial("claude")))');
	assert.equal(r.modelo, 'haiku'); assert.match(r.aviso, /não está mais disponível/);
});
