/* Interface gráfica; os agentes continuam executando nos próprios terminais. */
const paths = {
  terminal: '<path d="m5 5 6 7-6 7m9 0h6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', close: '<path d="m6 6 12 12M6 18 18 6"/>',
  folder: '<path d="M3 7V5h6l2 3h10v12H3Z"/>', search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  inbox: '<path d="m5 4-3 10v6h20v-6L19 4ZM2 14h6l2 3h4l2-3h6"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M7 16h10"/>',
  panel: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6Zm-4 9 3 3 5-6"/>',
  cube: '<path d="m12 2 9 5v10l-9 5-9-5V7Zm0 10 9-5M12 12 3 7m9 5v10M7.5 4.5l9 5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>', arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
  volume: '<path d="M11 4 6 8H3v8h3l5 4Zm4 4a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  gear: '<path d="M12 3l1.6 2.3 2.8-.5.9 2.7 2.6 1.2-.7 2.8 1.7 2.2-2.1 1.9.1 2.9-2.9.5-1.5 2.4-2.5-1.4-2.6 1.4-1.5-2.4-2.9-.5.1-2.9L3 13.6l1.7-2.2-.7-2.8 2.6-1.2.9-2.7 2.8.5Z"/><circle cx="12" cy="12" r="3"/>',
  claude: '<path d="m12 2 1 6 4-5-1 6 6-2-4 5 4 2-6 1 2 6-5-4-2 5-1-6-5 3 3-5-6-1 6-2-4-4 6 1Z"/>',
  codex: '<path d="m8 4-6 8 6 8m8-16 6 8-6 8m-3-14-2 12"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.terminal}</svg>`;
const $ = id => document.getElementById(id);
const hydrate = (root = document) => root.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
hydrate();
const chave = location.hash.slice(1) || sessionStorage.getItem('hive-key') || '';
sessionStorage.setItem('hive-key', chave);
history.replaceState(null, '', location.pathname);
const headers = {Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json'};
let state = null;
let selectedAgent = 'claude';
let closingId = null;
let terminal = null;
let fit = null;
let connection = null;
let terminalId = null;
let reconnectTimer;
let toastTimer;
let modelSource = null;
let connected = false;
let creating = false;
let notifications = false;
let observedStatuses = new Map();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function glyph(name, className = '') { const node = el('span', className); node.innerHTML = icon(name); return node; }
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6500); }
async function api(path, data) {
  const response = await fetch(`/api/${path}`, {method: data === undefined ? 'GET' : 'POST', headers, body: data === undefined ? undefined : JSON.stringify(data)});
  const result = await response.json();
  if (!response.ok) throw new Error(result.erro || 'Não foi possível completar a ação.');
  return result;
}
const action = (acao, extra = {}) => api('action', {acao, ...extra}).catch(error => toast(error.message));
const current = () => state?.conversas.find(c => c.id === state.ativa);
const agentInfo = id => state?.agentes.find(a => a.id === id);
const folderName = path => path?.split('/').filter(Boolean).at(-1) || '/';
const roleNames = {planeja: 'Planeja', executa: 'Executa', revisa: 'Revisa', avalia: 'Avalia'};
const statusNames = {trabalhando: 'Trabalhando', esperando: 'Aguardando você', pronto: 'Pronto'};
function duration(since) { if (!since) return ''; const sec = Math.max(0, Date.now() / 1000 - since); return sec < 3600 ? `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}` : sec < 86400 ? `${Math.floor(sec / 3600)}h` : `${Math.floor(sec / 86400)}d`; }

// Em árvore: cada agente logo abaixo de quem o delegou (`de`), não onde caiu na ordem de abertura.
// Devolve [conversa, nível]; quem tem o pai fora da lista (busca) vira raiz.
function emArvore(items) {
  const visiveis = new Set(items.map(c => c.id)); const ordem = []; const postos = new Set();
  const colocar = (c, nivel) => { if (postos.has(c.id)) return; postos.add(c.id); ordem.push([c, nivel]); for (const o of items) if (o.de === c.id) colocar(o, nivel + 1); };
  for (const c of items) if (!visiveis.has(c.de)) colocar(c, 0);
  for (const c of items) colocar(c, 0); // sobras de um ciclo em `de`
  return ordem;
}
// As conversas que a busca deixa à vista, na ordem da sidebar.
const naBusca = () => { const query = $('search').value.toLocaleLowerCase('pt-BR'); return state.conversas.filter(c => `${c.titulo} ${agentInfo(c.agente)?.nome} ${c.pasta}`.toLocaleLowerCase('pt-BR').includes(query)); };
function renderList() {
  if (!state) return;
  const query = $('search').value.toLocaleLowerCase('pt-BR');
  const list = $('conversation-list'); list.replaceChildren();
  const items = naBusca();
  list.append(el('div', 'list-label', query ? 'RESULTADOS' : 'NESTA SESSÃO'));
  if (!items.length) list.append(el('p', 'empty-list', query ? 'Nenhuma conversa encontrada.' : 'Seu próximo projeto começa com uma conversa. Use o + acima para começar.'));
  for (const [c, nivel] of emArvore(items)) {
    const button = el('button', `conversation-card${c.id === state.ativa ? ' active' : ''}`);
    if (nivel) { button.classList.add('child'); button.style.setProperty('--nivel', Math.min(nivel, 4)); } // recuo para no 4º nível, o card segue legível
    button.dataset.id = c.id; button.setAttribute('aria-current', c.id === state.ativa ? 'true' : 'false');
    button.title = `${c.titulo} · ${agentInfo(c.agente)?.nome} · ${c.pasta}`;
    const info = el('div'); info.append(el('div', 'conversation-title', c.titulo));
    const meta = el('div', 'conversation-meta');
    const dot = el('span', `small-status ${c.status}`); dot.title = statusNames[c.status] || 'Conversa aberta';
    meta.append(dot); if (c.papel) meta.append(el('span', `role-chip ${c.papel}`, roleNames[c.papel])); meta.append(el('span', 'folder-name', folderName(c.pasta)));
    meta.append(el('time', '', duration(c.desde)));
    info.append(meta); button.append(glyph(c.agente, `conversation-avatar ${c.agente}`), info);
    if (c.novo && c.id !== state.ativa) button.append(el('span', 'unread'));
    button.addEventListener('click', () => action('selecionar', {id: c.id})); list.append(button);
  }
  $('conversation-count').textContent = state.conversas.length;
  $('pending-count').textContent = state.conversas.filter(c => c.status === 'esperando' || (c.novo && c.id !== state.ativa)).length;
}
const flowFechados = new Set(); let flowRaiz = null; // raízes de orquestração cujo painel foi fechado no X
// Agentes de um orquestrador, em colunas pela profundidade de quem delegou a quem.
function renderFlow() {
  // Só a orquestração da conversa em tela: a raiz de quem está ativa e tudo que desce dela.
  const ativa = state.conversas.find(c => c.id === state.ativa);
  const pai = c => c.de && state.conversas.find(o => o.id === c.de);
  // Num ciclo em `de`, a raiz é o menor id dele, igual para qualquer ponto de partida.
  const raiz = c => { const vistos = new Map(); while (pai(c)) { if (vistos.has(c.id)) return [...vistos.values()].filter((_, i) => i >= [...vistos.keys()].indexOf(c.id)).reduce((a, b) => a.id < b.id ? a : b); vistos.set(c.id, c); c = pai(c); } return c; };
  const raizAtiva = ativa && raiz(ativa);
  const pertence = c => raiz(c) === raizAtiva;
  const nodes = raizAtiva && (raizAtiva.papel || raizAtiva.de || state.conversas.some(o => o.de === raizAtiva.id)) ? state.conversas.filter(pertence) : [];
  flowRaiz = nodes.length ? raizAtiva.id : null;
  $('flow').hidden = !nodes.length || flowFechados.has(flowRaiz); if (!nodes.length) return;
  const depth = new Map();
  const level = c => { if (depth.has(c.id)) return depth.get(c.id); depth.set(c.id, 0); const parent = c.de && nodes.find(o => o.id === c.de); const d = parent ? level(parent) + 1 : 0; depth.set(c.id, d); return d; };
  // A eval roda depois do review: fica numa coluna própria, depois de todas as outras.
  const ultima = Math.max(-1, ...nodes.filter(c => c.papel !== 'avalia').map(level));
  const columns = []; for (const c of nodes) (columns[c.papel === 'avalia' ? Math.max(level(c), ultima + 1) : level(c)] ||= []).push(c);
  const track = $('flow-track'); const rolagem = track.scrollLeft, rolagemY = track.scrollTop; const foco = document.activeElement?.closest?.('.flow-node')?.dataset.id; track.replaceChildren(); const inner = el('div', 'flow-inner'); track.append(inner);
  columns.filter(Boolean).forEach((group, i) => {
    if (i) { const link = el('div', `flow-link${group.some(c => c.status === 'trabalhando') ? ' busy' : ''}`); link.setAttribute('aria-hidden', 'true'); link.append(glyph('arrow')); inner.append(link); }
    const column = el('div', 'flow-col');
    for (const c of group) {
      const node = el('button', `flow-node ${c.agente}${c.id === state.ativa ? ' active' : ''}`); node.type = 'button'; node.dataset.id = c.id;
      node.title = `${c.titulo} · ${agentInfo(c.agente)?.nome} · ${c.pasta}`;
      const text = el('span', 'flow-text'); text.append(el('strong', '', roleNames[c.papel] || agentInfo(c.agente)?.nome), el('small', '', c.modelo || agentInfo(c.agente)?.nome || ''));
      if (c.papel === 'avalia' && c.titulo) text.append(el('small', 'flow-from', c.titulo)); // o título traz qual eval é e o andamento
      const parent = c.de && state.conversas.find(o => o.id === c.de); if (parent) text.append(el('small', 'flow-from', `delegado por ${roleNames[parent.papel] || agentInfo(parent.agente)?.nome}`));
      const status = el('span', 'flow-status'); status.append(el('span', `small-status ${c.status}`), el('span', '', statusNames[c.status] || 'Aberta'), el('time', '', duration(c.desde)));
      node.append(glyph(c.agente, `flow-avatar ${c.agente}`), text, status); node.addEventListener('click', () => action('selecionar', {id: c.id})); column.append(node);
    }
    inner.append(column);
  });
  limitesFlow(); track.scrollLeft = rolagem; track.scrollTop = rolagemY; if (foco) track.querySelector(`[data-id="${CSS.escape(foco)}"]`)?.focus({preventScroll: true});
}
let alertKey = '';
function switchButton(label, checked, onToggle) {
  const sw = el('button', 'switch'); sw.type = 'button'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', String(checked)); sw.setAttribute('aria-label', label); sw.append(el('span'));
  sw.onclick = () => onToggle(!checked); return sw;
}
// Slider arrastável: o texto acompanha enquanto arrasta; salva só ao soltar.
function sliderField(label, name, value, min, max, show, onChange) {
  const box = el('label', 'slider'); const head = el('span', 'slider-head'); const out = el('span', 'slider-value');
  const input = el('input'); input.type = 'range'; input.min = min; input.max = max; input.step = 1; input.value = value; input.setAttribute('aria-label', name);
  const paint = () => { const n = Number(input.value); out.textContent = show(n); input.setAttribute('aria-valuetext', show(n)); input.style.setProperty('--fill', `${(n - min) / (max - min) * 100}%`); };
  input.addEventListener('input', paint); input.addEventListener('change', () => onChange(Number(input.value)));
  paint(); head.append(el('span', '', label), out); box.append(head, input); return box;
}
const minutesText = min => min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
function alertRule(title, hint, switchLabel, on, onToggle, sliders) {
  const rule = el('div', 'alert-rule'); rule.classList.toggle('off', !on);
  const head = el('div', 'alert-rule-head'); const text = el('div'); text.append(el('strong', '', title), el('small', '', hint));
  head.append(text, switchButton(switchLabel, on, onToggle)); rule.append(head, ...sliders); return rule;
}
// Uma coluna por agente instalado; só é refeita quando a configuração muda, para não tirar o foco dos sliders.
function renderAlertSettings() {
  const agents = state.agentes.filter(a => a.instalado); const key = JSON.stringify([state.alertas, agents.map(a => a.id)]);
  if (key === alertKey || $('alert-settings').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; alertKey = key;
  const focused = $('alert-settings').contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
  $('alert-settings').replaceChildren();
  for (const a of agents) {
    const value = structuredClone(state.alertas[a.id]);
    const save = () => api('action', {acao: 'alertas', agente: a.id, valor: value}).catch(error => { $('settings-error').textContent = error.message; });
    const col = el('div', `alert-agent ${a.id}`); col.append(el('h3', '', a.nome));
    col.append(alertRule('Janela de 5h', 'Avisa se gastar rápido no começo da janela', `Alerta da janela de 5h, ${a.nome}`, value.cinco.ligado, on => { value.cinco.ligado = on; save(); }, [
      sliderField('Gasto acima de', `Gasto acima de, janela de 5h, ${a.nome}`, value.cinco.pct, 1, 99, n => `${n}%`, n => { value.cinco.pct = n; save(); }),
      sliderField('Em menos de', `Em menos de, janela de 5h, ${a.nome}`, value.cinco.min, 5, 299, minutesText, n => { value.cinco.min = n; save(); }),
    ]));
    col.append(alertRule('Limite semanal', 'Avisa a cada fatia gasta do limite no dia', `Alerta semanal, ${a.nome}`, value.semanal.ligado, on => { value.semanal.ligado = on; save(); }, [
      sliderField('Avisar a cada', `Avisar a cada, limite semanal no dia, ${a.nome}`, value.semanal.passo, 1, 100, n => `${n}%`, n => { value.semanal.passo = n; save(); }),
    ]));
    $('alert-settings').append(col);
  }
  // O switch é refeito quando o servidor confirma: devolve o foco a ele para quem usa o teclado.
  if (focused) [...$('alert-settings').querySelectorAll('[aria-label]')].find(e => e.getAttribute('aria-label') === focused)?.focus();
}
function renderAlert() {
  const a = state.alerta; const dialog = $('alert-dialog');
  if (!a) { shownAlert = null; if (dialog.open) dialog.close(); return; }
  if (dialog.open && shownAlert === a.id) return;
  shownAlert = a.id;
  const gastos = a.tipo === 'cinco' ? `${a.pct}% da janela de 5h em ${Math.floor(a.minutos / 60)}h${String(a.minutos % 60).padStart(2, '0')}` : `${a.gasto}% do limite semanal hoje (${a.pct}% no total)`;
  $('alert-title').textContent = `Você já gastou ${gastos}.`;
  $('alert-text').textContent = `${a.criando ? `A nova conversa do ${a.nome} só começa se você continuar. ` : ''}${a.pausado ? `O que o ${a.nome} está executando ficou pausado.` : `Não foi possível pausar o que o ${a.nome} executa.`} Quer continuar ou parar?`;
  if (!dialog.open) dialog.showModal(); $('alert-continue').focus();
}
function renderSettings() {
  renderAlertSettings(); renderAlert();
  const config = state.config || {}; const sw = $('orchestra-switch');
  sw.setAttribute('aria-checked', String(Boolean(config.ligada))); sw.disabled = !config.repo;
  $('settings-repo').textContent = config.repo ? config.repo : 'A pasta da conversa atual não está num repositório git.';
  $('settings-repo').parentElement.classList.toggle('missing', !config.repo);
}
let usageOpen = null; let usageDismissed = null;
function resetText(seconds) {
  const date = new Date(seconds * 1000); const now = new Date(); const left = Math.max(0, Math.round((date - now) / 60000));
  const day = date.toDateString() === now.toDateString() ? 'hoje' : date.toLocaleDateString('pt-BR', {weekday: 'short', day: '2-digit', month: '2-digit'});
  const time = date.toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit', timeZoneName: 'short'});
  const rest = left >= 1440 ? `${Math.floor(left / 1440)}d ${Math.floor(left % 1440 / 60)}h` : left >= 60 ? `${Math.floor(left / 60)}h ${left % 60}min` : `${left}min`;
  return `${day}, ${time} (em ${rest})`;
}
function usageWindow(used, resets, label, now) {
  if (!Number.isFinite(used) || !(resets > now)) return null;
  const line = el('div', 'usage-window');
  line.append(el('strong', '', `${label}: ${Math.round(Math.min(100, Math.max(0, used)))}% usado`), el('span', '', `Renova ${resetText(resets)}`));
  return line;
}
let welcomeKey = '';
function renderWelcome() {
  const key = state.agentes.map(a => `${a.id}:${a.instalado}`).join(); if (key === welcomeKey) return; welcomeKey = key;
  $('welcome-agents').replaceChildren();
  for (const a of state.agentes) {
    const button = el('button', `welcome-agent ${a.id}`); button.type = 'button'; button.disabled = !a.instalado;
    const name = el('span'); name.append(el('strong', '', a.nome), el('small', '', a.instalado ? '' : 'Não instalado'));
    if (!a.instalado) button.title = `${a.nome} não encontrado. Instale e faça login pelo terminal.`;
    button.append(glyph(a.id, 'agent-choice-icon'), name); button.onclick = () => openCreate(a.id);
    $('welcome-agents').append(button);
  }
}
function renderUsage() {
  const focused = document.activeElement?.closest?.('.usage-row')?.dataset.agent; const now = Date.now() / 1000;
  $('usage').replaceChildren();
  for (const a of state.agentes.filter(a => a.instalado)) {
    const row = el('div', `usage-row ${a.id}`); row.dataset.agent = a.id; const trigger = el('button', 'usage-trigger'); trigger.type = 'button'; const title = el('div', 'usage-title');
    const parts = (a.uso || '').split(' ').map(Number); const five = usageWindow(parts[0], parts[1], 'Janela de 5h', now); const week = usageWindow(parts[2], parts[3], 'Janela semanal', now); const known = Boolean(five);
    title.append(glyph(a.id), el('strong', '', a.nome), el('span', '', known ? `${Math.round(parts[0])}% / 5h` : week ? `${Math.round(parts[2])}% / 7d` : 'Uso indisponível'));
    const track = el('div', 'usage-track'); const fill = el('div', 'usage-fill'); fill.style.width = known ? `${Math.max(0, Math.min(100, parts[0]))}%` : '0%'; track.append(fill);
    const tip = el('div', 'usage-tip'); tip.id = `usage-tip-${a.id}`; tip.setAttribute('role', 'tooltip'); tip.append(el('h3', '', `${a.nome}${a.plano ? ` · ${a.plano}` : ''}`));
    if (known || week) {
      tip.append(five || el('div', 'usage-window', 'Janela de 5h: sem dado atual (já renovou)')); tip.append(week || el('div', 'usage-window', 'Janela semanal: indisponível'));
      tip.append(el('p', '', 'É a renovação do limite de uso, não a cobrança da assinatura. Atualiza quando o agente responde.'));
    } else tip.append(el('p', '', a.id === 'claude' ? 'Sem dado de uso: ele chega quando uma conversa do Hive recebe resposta, e não existe com login por API.' : 'Sem dado de uso do plano. Ele só existe com login pelo ChatGPT.'));
    const open = usageOpen === a.id; row.classList.toggle('open', open); row.classList.toggle('dismissed', usageDismissed === a.id); trigger.setAttribute('aria-expanded', String(open)); trigger.setAttribute('aria-describedby', tip.id);
    const close = () => { usageOpen = null; usageDismissed = a.id; renderUsage(); $('usage').querySelector(`[data-agent="${a.id}"] .usage-trigger`).focus(); };
    trigger.addEventListener('click', () => { usageDismissed = null; usageOpen = usageOpen === a.id ? null : a.id; renderUsage(); $('usage').querySelector(`[data-agent="${a.id}"] .usage-trigger`).focus(); });
    row.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } });
    row.addEventListener('mouseleave', () => { if (usageDismissed === a.id) { usageDismissed = null; row.classList.remove('dismissed'); } });
    trigger.addEventListener('blur', () => { if (usageDismissed === a.id) { usageDismissed = null; row.classList.remove('dismissed'); } });
    trigger.append(title, track); row.append(trigger, tip); $('usage').append(row);
    if (focused === a.id) trigger.focus();
  }
}
document.addEventListener('click', event => { if (usageOpen && !event.target.closest('.usage-row')) { usageOpen = null; renderUsage(); } });
setInterval(() => { if (state.agentes) renderUsage(); }, 30000);
function render() {
  const c = current(); const a = c && agentInfo(c.agente);
  $('workspace-name').textContent = folderName(c?.pasta || state.pasta);
  $('workspace-name').title = c?.pasta || state.pasta;
  $('breadcrumb-folder').textContent = folderName(c?.pasta || state.pasta);
  $('breadcrumb-title').textContent = c?.titulo || 'Visão geral';
  renderWelcome();
  $('welcome').hidden = Boolean(c); $('agent-header').hidden = !c; $('terminal-section').hidden = !c;
  $('voice-button').setAttribute('aria-pressed', String(state.voz.ligada));
  $('voice-button').disabled = state.voz.preparando;
  $('mic-button').setAttribute('aria-pressed', String(state.microfone.fase !== 'desligado'));
  $('mic-button').disabled = !c;
  $('session-label').textContent = state.microfone.fase === 'baixando' ? `Baixando ditado${state.microfone.progresso == null ? '…' : ` · ${Math.floor(state.microfone.progresso * 100)}%`}` : state.microfone.fase === 'ouvindo' ? 'Ouvindo · o texto será digitado sem enviar' : state.microfone.fase === 'carregando' ? 'Preparando ditado…' : state.voz.falando ? 'Lendo resposta em voz alta' : c ? `${state.conversas.length} conversa${state.conversas.length > 1 ? 's' : ''} · execução local` : 'Pronto para começar';
  $('notice').hidden = !state.aviso; $('notice-text').textContent = state.aviso;
  if (c) {
    $('agent-name').textContent = a.nome; $('agent-version').textContent = a.versao ? `v${a.versao}` : '';
    $('agent-version').title = 'Versão do aplicativo';
    $('agent-status').textContent = statusNames[c.status] || 'Conversa aberta'; $('agent-status').className = `status-badge ${c.status}`;
    $('agent-avatar').className = `agent-avatar ${c.agente}`; $('agent-avatar').innerHTML = icon(c.agente);
    $('agent-plan').textContent = a.plano; $('agent-plan').hidden = !a.plano;
    $('agent-path').textContent = c.pasta; $('agent-path').title = c.pasta;
    $('model-name').textContent = c.modelo || 'Identificando…';
    $('terminal-label').textContent = c.status === 'trabalhando' ? 'Agente trabalhando' : c.status === 'esperando' ? 'O agente precisa de você' : 'Conversa ao vivo';
  }
  renderList(); renderUsage(); renderFlow(); renderSettings();
  if ((c?.id || null) !== terminalId) connectTerminal(c?.id || null);
  for (const conversation of state.conversas) {
    const old = observedStatuses.get(conversation.id);
    if (notifications && document.hidden && old === 'trabalhando' && ['pronto', 'esperando'].includes(conversation.status)) {
      const notification = new Notification(`${agentInfo(conversation.agente).nome} · ${statusNames[conversation.status]}`, {body: conversation.titulo, tag: conversation.id});
      notification.onclick = () => { window.focus(); action('selecionar', {id: conversation.id}); notification.close(); };
    }
  }
  observedStatuses = new Map(state.conversas.map(c => [c.id, c.status]));
}
function connectivity(value) { connected = value; document.body.classList.toggle('disconnected', !value); $('connection-label').textContent = value ? 'Conectado localmente' : 'Reconectando…'; }
async function followState() {
  let previous = '';
  while (true) {
    try {
      const next = await api('state');
      const serialized = JSON.stringify(next);
      connectivity(true);
      if (serialized !== previous) { state = next; render(); previous = serialized; }
    } catch (error) { connectivity(false); if (!state) toast(error.message); }
    await new Promise(resolve => setTimeout(resolve, 700));
  }
}
function sizeTerminal() { if (!terminal || $('terminal-section').hidden) return; try { fit.fit(); if (connection?.readyState === WebSocket.OPEN) connection.send(JSON.stringify({tipo: 'tamanho', colunas: terminal.cols, linhas: terminal.rows})); } catch {} }
function connectTerminal(id) {
  clearTimeout(reconnectTimer);
  if (connection) { connection.onclose = null; connection.close(); connection = null; }
  terminalId = id;
  if (!id) { terminal?.dispose(); terminal = null; $('terminal').replaceChildren(); return; }
  if (!terminal) {
    terminal = new Terminal({cursorBlink: true, fontFamily: '"SFMono-Regular", Menlo, Monaco, Consolas, monospace', fontSize: 12, lineHeight: 1.3, scrollback: 10000, allowProposedApi: false, theme: {background: '#0b1117', foreground: '#ccd8df', cursor: '#35d8df', selectionBackground: '#25616d88', black: '#18232d', red: '#e78e98', green: '#76c9a3', yellow: '#e3c085', blue: '#8caef0', magenta: '#bd9bdc', cyan: '#6bcdd2', white: '#d0dce3', brightBlack: '#6b8394', brightRed: '#ffb1bb', brightGreen: '#a3e2bd', brightYellow: '#f6dba7', brightBlue: '#b2cbff', brightMagenta: '#d7b9f0', brightCyan: '#9de4e7', brightWhite: '#f0f5f8'}});
    fit = new FitAddon.FitAddon(); terminal.loadAddon(fit); terminal.open($('terminal'));
    terminal.onData(dados => { if (connection?.readyState === WebSocket.OPEN) connection.send(JSON.stringify({tipo: 'entrada', dados})); });
    terminal.onBell(() => { if (document.hidden) document.title = '● Hive · agente precisa de você'; });
    terminal.attachCustomKeyEventHandler(event => !handleShortcut(event));
  } else terminal.reset();
  $('terminal-reconnect').hidden = true;
  connection = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/terminal?id=${encodeURIComponent(id)}&key=${encodeURIComponent(chave)}`);
  connection.onopen = () => { sizeTerminal(); if (!document.querySelector('dialog[open]')) terminal.focus(); };
  connection.onmessage = event => terminal?.write(event.data);
  connection.onclose = () => { if (terminalId !== id) return; $('terminal-reconnect').hidden = false; reconnectTimer = setTimeout(() => { if (state?.conversas.some(c => c.id === id)) connectTerminal(id); }, 1400); };
  requestAnimationFrame(sizeTerminal);
}
// Imagem colada ou solta: o servidor guarda o arquivo e o agente recebe o caminho, que Claude Code e Codex anexam.
async function sendImages(files) {
  const images = [...files].filter(f => f.type.startsWith('image/'));
  if (!images.length || !terminal) return;
  const paths = [];
  try {
    for (const file of images) {
      const response = await fetch('/api/image', {method: 'POST', headers: {Authorization: headers.Authorization}, body: file});
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.erro || 'Não foi possível enviar a imagem.');
      paths.push(/[\s'"\\]/.test(body.caminho) ? `'${body.caminho.replace(/'/g, "'\\''")}'` : body.caminho);
    }
    if (connection?.readyState !== WebSocket.OPEN) throw new Error('Terminal desconectado. Aguarde a reconexão e tente de novo.');
    terminal.paste(`${paths.join(' ')} `);
    terminal.focus();
    toast(paths.length > 1 ? `${paths.length} imagens enviadas ao agente.` : 'Imagem enviada ao agente.');
  } catch (error) { toast(error.message); }
}
$('terminal').addEventListener('paste', event => {
  const files = [...(event.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
  if (!files.length) return;
  event.preventDefault(); event.stopPropagation(); sendImages(files);
}, true);
$('terminal').addEventListener('dragover', event => { if ([...(event.dataTransfer?.types || [])].includes('Files')) event.preventDefault(); });
$('terminal').addEventListener('drop', event => {
  const files = [...(event.dataTransfer?.files || [])];
  if (!files.length) return;
  event.preventDefault();
  if (files.some(f => f.type.startsWith('image/'))) sendImages(files); else toast('Só é possível soltar imagens no terminal.');
});
new ResizeObserver(() => requestAnimationFrame(sizeTerminal)).observe($('terminal'));
window.addEventListener('focus', () => { document.title = 'Hive · seu espaço de trabalho'; });

function modelChoices(id) {
  const options = [];
  if (id === 'claude') options.push({id: 'fable', name: 'Fable', description: 'Alias do Claude · versão definida pelo agente.'}, {id: 'opus', name: 'Opus', description: 'Alias do Claude · versão definida pelo agente.'}, {id: 'sonnet', name: 'Sonnet', description: 'Alias do Claude · versão definida pelo agente.'}, {id: 'haiku', name: 'Haiku', description: 'Alias do Claude · versão definida pelo agente.'});
  else if (current()?.agente === id && current().modelo) options.push({id: current().modelo, name: current().modelo, description: 'Modelo identificado na conversa atual.'});
  return options;
}
function createOptions() {
  const select = $('create-model'); select.replaceChildren();
  const choices = modelChoices(selectedAgent);
  const agent = state.agentes.find(a => a.id === selectedAgent);
  const remembered = agent?.modelo || '';
  // Um modelo lembrado que não é alias (ID digitado antes) continua disponível.
  if (remembered && !choices.some(option => option.id === remembered)) choices.unshift({id: remembered, name: remembered});
  for (const option of choices) { const node = el('option', '', option.name); node.value = option.id; select.append(node); }
  const other = el('option', '', 'Outro modelo…'); other.value = '__custom__'; select.append(other);
  // Sem modelo lembrado (Codex na primeira vez) o ID é digitado; vazio deixa o agente decidir.
  select.value = remembered || '__custom__';
  $('create-custom-model').hidden = select.value !== '__custom__'; $('create-custom-model').value = '';
  if (agent?.aviso) $('create-error').textContent = agent.aviso;
}
function openCreate(agentId) {
  if (!state || !connected) return toast('Aguarde a conexão com o servidor local.');
  $('create-error').textContent = ''; $('create-folder').value = current()?.pasta || state.pasta;
  selectedAgent = (typeof agentId === 'string' && agentId) || current()?.agente || state.agentes.find(a => a.instalado)?.id || 'claude';
  $('agent-choices').replaceChildren();
  for (const a of state.agentes) {
    const label = el('label', `agent-choice ${a.id}${a.instalado ? '' : ' unavailable'}`);
    const radio = el('input'); radio.type = 'radio'; radio.name = 'agent'; radio.value = a.id; radio.checked = selectedAgent === a.id;
    const name = el('span'); name.append(el('strong', '', a.nome), el('small', '', a.instalado ? 'Disponível neste computador' : 'Instale para continuar'));
    label.append(radio, glyph(a.id, 'agent-choice-icon'), name, glyph('check', 'choice-check'));
    radio.addEventListener('change', () => { selectedAgent = a.id; createOptions(); if (!a.instalado) $('create-error').textContent = `${a.nome} não encontrado. Instale e faça login pelo terminal.`; });
    $('agent-choices').append(label);
  }
  createOptions(); $('create-dialog').showModal(); $('create-submit').focus();
}
function openModel() {
  const c = current(); if (!c) return;
  modelSource = {...c}; $('model-options').replaceChildren(); $('custom-model').value = ''; $('model-error').textContent = '';
  for (const option of modelChoices(c.agente).filter(option => c.agente !== 'codex' || option.id)) {
    const label = el('label', 'model-option'); const radio = el('input'); radio.type = 'radio'; radio.name = 'model'; radio.value = option.id; radio.checked = option.id === c.modelo || (c.agente === 'claude' && option.id && c.modelo?.toLowerCase().startsWith(option.id)) || false;
    radio.addEventListener('change', () => { $('custom-model').value = ''; });
    const text = el('span'); text.append(el('strong', '', option.name), el('small', '', option.description)); label.append(radio, text); $('model-options').append(label);
  }
  $('model-dialog').showModal();
}
async function createConversation(values, errorId, buttonId, dialogId) {
  if (creating) return;
  creating = true; $(buttonId).disabled = true; $(errorId).textContent = '';
  try { await api('conversations', values); $(dialogId).close(); }
  catch (error) { $(errorId).textContent = error.message; }
  finally { creating = false; $(buttonId).disabled = false; }
}
$('create-form').addEventListener('submit', event => {
  event.preventDefault(); createConversation({agente: selectedAgent, modelo: $('create-model').value === '__custom__' ? $('create-custom-model').value.trim() : $('create-model').value, pasta: $('create-folder').value.trim()}, 'create-error', 'create-submit', 'create-dialog');
});
$('create-model').addEventListener('change', () => { $('create-custom-model').hidden = $('create-model').value !== '__custom__'; if (!$('create-custom-model').hidden) $('create-custom-model').focus(); });
$('model-form').addEventListener('submit', async event => {
  event.preventDefault(); if (!modelSource) return;
  if ($('model-submit').disabled) return;
  $('model-submit').disabled = true; $('model-error').textContent = '';
  try {
    const chosen = $('custom-model').value.trim() || document.querySelector('input[name=model]:checked')?.value || '';
    if (!chosen) throw new Error('Escolha um modelo ou informe um ID.');
    await api('action', {acao: 'modelo', id: modelSource.id, modelo: chosen});
    $('model-dialog').close();
  } catch (error) { $('model-error').textContent = error.message; }
  finally { $('model-submit').disabled = false; }
});
$('custom-model').addEventListener('input', () => { if ($('custom-model').value) document.querySelectorAll('input[name=model]').forEach(radio => { radio.checked = false; }); });
$('new-conversation').onclick = openCreate; $('welcome-create').onclick = openCreate;
$('search').addEventListener('input', renderList); $('model-button').onclick = openModel;
let shownAlert = null;
const decide = decisao => action('alerta', {decisao, id: shownAlert});
$('alert-continue').onclick = () => decide('continuar'); $('alert-stop').onclick = () => decide('parar');
// Esc não decide: continuar ou parar é sempre uma escolha explícita.
$('alert-dialog').addEventListener('cancel', event => event.preventDefault());
// A engrenagem também reabre o painel de orquestração fechado no X.
$('settings').onclick = () => { $('settings-error').textContent = ''; if (flowFechados.delete(flowRaiz)) renderFlow(); selectSettingsTab(settingsTabs[0]); $('settings-dialog').showModal(); };
$('flow-close').onclick = () => { if (flowRaiz) flowFechados.add(flowRaiz); $('flow').hidden = true; $('settings').focus(); };
// Altura do painel: arrastar a borda de baixo (ou setas com a borda focada); menor que os cards, a trilha rola.
// Mínimo: o card mais alto inteiro (nunca corta no meio). Máximo: a coluna mais alta, sem espaço sobrando.
function limitesFlow() {
  const track = $('flow-track'), cards = [...track.querySelectorAll('.flow-node')]; if (!cards.length || !track.offsetHeight && !track.getClientRects().length) return null; // oculto: cards medem 0
  const min = Math.ceil(Math.max(...cards.map(c => c.getBoundingClientRect().height))) + 2 + (track.offsetHeight - track.clientHeight); // + padding e barra de rolagem horizontal track.style.setProperty('--flow-min', `${min}px`);
  const max = Math.max(min, Math.min(window.innerHeight * 0.7, Math.ceil(Math.max(...[...track.querySelectorAll('.flow-col')].map(c => c.getBoundingClientRect().height))) + 2));
  if (track.style.height) track.style.height = `${Math.round(Math.min(max, Math.max(min, parseFloat(track.style.height))))}px`;
  return {min, max};
}
const setFlowHeight = h => { const l = limitesFlow(); if (l) $('flow-track').style.height = `${Math.round(Math.min(l.max, Math.max(l.min, h)))}px`; };
let arrastando = null;
$('flow-resize').addEventListener('pointerdown', event => {
  if (arrastando !== null) return; event.preventDefault(); const handle = event.currentTarget; handle.setPointerCapture(event.pointerId); arrastando = event.pointerId;
  const startY = event.clientY, startH = $('flow-track').getBoundingClientRect().height;
  const move = e => { if (e.pointerId === arrastando) setFlowHeight(startH + e.clientY - startY); };
  const end = e => { if (e.pointerId !== arrastando) return; arrastando = null; handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', end); handle.removeEventListener('pointercancel', end); };
  handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
});
$('flow-resize').addEventListener('keydown', event => {
  const d = {ArrowUp: -16, ArrowDown: 16}[event.key]; if (!d) return; event.preventDefault(); setFlowHeight($('flow-track').getBoundingClientRect().height + d);
});
$('orchestra-switch').onclick = async () => {
  const sw = $('orchestra-switch'); if (sw.disabled) return; sw.disabled = true; $('settings-error').textContent = '';
  try { await api('action', {acao: 'orquestracao', ligada: sw.getAttribute('aria-checked') !== 'true', repo: state.config?.repo}); state = await api('state'); render(); }
  catch (error) { $('settings-error').textContent = error.message; }
  finally { renderSettings(); }
};
const settingsTabs = [...document.querySelectorAll('.settings-tabs [role=tab]')];
function selectSettingsTab(tab, focus) {
  for (const t of settingsTabs) { const on = t === tab; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; $(t.getAttribute('aria-controls')).hidden = !on; }
  if (focus) tab.focus();
}
settingsTabs.forEach((tab, i) => {
  tab.onclick = () => selectSettingsTab(tab);
  tab.addEventListener('keydown', event => {
    const n = settingsTabs.length; const alvo = {ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1}[event.key];
    if (alvo === undefined) return; event.preventDefault(); selectSettingsTab(settingsTabs[alvo], true);
  });
});
$('help').onclick = () => $('help-dialog').showModal();
$('pending').onclick = () => action('pendente');
$('toggle-sidebar').onclick = () => { document.body.classList.toggle('sidebar-hidden'); requestAnimationFrame(sizeTerminal); };
$('terminal-focus').onclick = () => terminal?.focus();
$('voice-button').onclick = () => action('voz'); $('mic-button').onclick = () => action('ditado');
$('dismiss-notice').onclick = () => action('aviso');
function askClose() { if (!current()) return; closingId = current().id; $('close-dialog').showModal(); $('confirm-close').focus(); }
function stepConversation(step) {
  const list = state && emArvore(naBusca()).map(([c]) => c); if (!list?.length) return;
  const i = list.findIndex(c => c.id === state.ativa);
  const destino = list[i < 0 ? (step > 0 ? 0 : list.length - 1) : (i + step + list.length) % list.length];
  if (destino.id !== state.ativa) action('selecionar', {id: destino.id});
}
$('close-conversation').onclick = askClose;
$('confirm-close').onclick = async () => { if (!closingId) return; await action('fechar', {id: closingId}); $('close-dialog').close(); };
document.querySelectorAll('[data-dismiss]').forEach(button => { button.onclick = () => button.closest('dialog').close(); });
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.addEventListener('click', event => { if (event.target !== dialog || dialog.id === 'alert-dialog') return; const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); });
  dialog.addEventListener('close', () => terminal?.focus());
});
function handleShortcut(event) {
  if (event.type !== 'keydown' || event.repeat || document.querySelector('dialog[open]')) return false;
  const alt = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
  const campo = event.target.closest?.('input, textarea') && !event.target.closest('.xterm');
  if ((event.ctrlKey && event.key.toLowerCase() === 't') || (alt && event.code === 'KeyT')) { event.preventDefault(); openCreate(); return true; }
  if (event.ctrlKey && event.key.toLowerCase() === 'q') { event.preventDefault(); action('ditado'); return true; }
  // Com Alt, o macOS troca event.key por outro caractere: as letras usam event.code.
  if ((event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === 'w') || (alt && event.code === 'KeyW')) { event.preventDefault(); askClose(); return true; }
  if (alt && event.code === 'KeyV') { event.preventDefault(); action('voz'); return true; }
  if (alt && !campo && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { event.preventDefault(); stepConversation(event.key === 'ArrowDown' ? 1 : -1); return true; }
  if (event.key === 'Escape') action('calar');
  return false;
}
document.addEventListener('keydown', event => { if (!event.target.closest('.xterm')) handleShortcut(event); });
// A permissão de notificações só é solicitada por uma ação explícita.
const notifyButton = el('button', 'icon-button'); notifyButton.setAttribute('aria-label', 'Ativar notificações'); notifyButton.title = 'Ativar notificações quando outra janela estiver em foco'; notifyButton.innerHTML = icon('inbox');
if ('Notification' in window) { $('connection-label').after(notifyButton); notifyButton.onclick = async () => { notifications = await Notification.requestPermission() === 'granted'; toast(notifications ? 'Notificações ativadas nesta sessão.' : 'Notificações não foram ativadas.'); }; }
followState();
setInterval(() => { if (state && !document.querySelector('dialog[open]')) renderList(); }, 30000);
