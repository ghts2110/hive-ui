import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ler, definir, papel, chave} from '../sidebar/orquestracao.js';

const git = (pasta, ...args) => execFileSync('git', ['-C', pasta, ...args], {encoding: 'utf8'}).trim();
function repositorio(t) {
	const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'hive-orquestracao-')));
	t.after(() => rmSync(raiz, {recursive: true, force: true}));
	git(raiz, 'init', '-q');
	return raiz;
}

test('lê a chave do git config do repositório, desligada por padrão', t => {
	const raiz = repositorio(t);
	assert.deepEqual(ler(raiz), {repo: raiz, ligada: false});
	git(raiz, 'config', chave, 'true');
	assert.deepEqual(ler(raiz), {repo: raiz, ligada: true});
});

test('liga e desliga a mesma chave que o git config grava na mão', t => {
	const raiz = repositorio(t);
	mkdirSync(join(raiz, 'sub'));
	assert.deepEqual(definir(join(raiz, 'sub'), true), {repo: raiz, ligada: true});
	assert.equal(git(raiz, 'config', '--get', chave), 'true');
	assert.equal(ler(raiz).ligada, true);
	definir(raiz, false);
	assert.equal(git(raiz, 'config', '--get', chave), 'false');
	assert.equal(ler(raiz).ligada, false);
});

test('fora de um repositório não liga nada', t => {
	const pasta = realpathSync(mkdtempSync(join(tmpdir(), 'hive-fora-')));
	t.after(() => rmSync(pasta, {recursive: true, force: true}));
	assert.deepEqual(ler(pasta), {ligada: false});
	assert.throws(() => definir(pasta, true), /repositório git/);
	assert.throws(() => definir(pasta, 'sim'), /inválido/);
});

test('só aceita os papéis conhecidos', () => {
	assert.equal(papel('revisa'), 'revisa');
	assert.equal(papel('avalia'), 'avalia');
	assert.equal(papel('constructor'), '');
	assert.equal(papel(undefined), '');
});
