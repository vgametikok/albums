import { mountShell } from './ui.js?v=ink261223f';

// Every guide and directory has real HTML links, even without JavaScript.
const directory = document.getElementById('guides');
mountShell('guides', { compact: true }).catch(e => console.error('Guides', e?.name));

if (directory) {
  const tools = directory.querySelector('.directory-filter');
  const field = tools.querySelector('input');
  const buttons = [...tools.querySelectorAll('button')];
  const normalize = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLocaleLowerCase(document.documentElement.lang);
  const cards = [...directory.querySelectorAll('.directory-card')].map(node => [node, normalize(node.textContent)]);
  let topic = '';
  function filter() {
    const words = normalize(field.value.trim()).split(/\s+/);
    let found = 0;
    for (const [card, content] of cards) {
      card.hidden = !!(topic && card.dataset.type !== topic) || !words.every(word => content.includes(word));
      if (!card.hidden) found++;
    }
    document.querySelector('#no-articles').hidden = found > 0;
  }
  field.addEventListener('input', filter);
  for (const button of buttons) button.onclick = () => {
    topic = button.dataset.kind;
    buttons.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    filter();
  };
  tools.hidden = false;
}
