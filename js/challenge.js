// Paper cards are deliberately independent of checkout, uploads and storage.
// Do not include guest links or the demo QR on something a host might print.
import { initI18n, t } from './i18n.js?v=ink261223e';

await initI18n();
document.title = t('hunt_title') + ' | Albums.ink';
for (const node of document.querySelectorAll('[data-i18n]')) {
  node.textContent = t(node.dataset.i18n);
}
const name = document.querySelector('#dedicate');
const sheet = document.querySelector('#cards');
const edit = document.querySelector('#edit');
const live = document.querySelector('.live');
const rows = Array.from(sheet.querySelectorAll('li span'), (label,i) => {
  const input = document.createElement('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.maxLength = 56;
  input.value = label.textContent;
  input.setAttribute('aria-label', t('hunt_edit')+' · '+(i + 1));
  input.addEventListener('input', () => {
    sheet.classList.add('custom');
    label.textContent = input.value.trim() || t(label.dataset.i18n);
  });
  input.addEventListener('blur', () => { input.value = label.textContent; });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') (rows[i+1]?.input || edit).focus();
    if (event.key === 'Escape') { edit.click(); edit.focus(); }
  });
  label.after(input);
  return { label, input };
});

name.addEventListener('input', () => {
  for (const p of sheet.querySelectorAll('.dedication')) p.textContent = name.value.trim();
});
edit.addEventListener('click', () => {
  const editing = sheet.classList.toggle('editing');
  edit.setAttribute('aria-pressed',String(editing));
  edit.querySelector('span').textContent = t(editing ? 'hunt_done' : 'hunt_edit');
  if (editing) rows[0].input.focus();
});

document.querySelector('#shuffle').addEventListener('click', () => {
  // Rotate between cards, then randomize within each group. Every card
  // gets three new prompts without losing a host's edits.
  const original = rows.map(({label}) => label.textContent);
  const groups = original.length / 3;
  const mixed = Array.from({length:groups}, () => []);
  const offsets = [1,2,3];
  for (let group=0; group<groups; group++) {
    for (let i=2; i>0; i--) {
      const j = Math.floor(Math.random()*(i+1));
      [offsets[i],offsets[j]] = [offsets[j],offsets[i]];
    }
    for (let i=0; i<3; i++) mixed[(group+offsets[i])%groups].push(original[group*3+i]);
  }
  mixed.flat().forEach((text,i) => {
    rows[i].label.textContent = text;
    rows[i].input.value = text;
  });
  live.replaceChildren(document.createTextNode(t('hunt_shuffled')));
});
document.querySelector('#print-cards').addEventListener('click', () => window.print());
document.querySelector('#actions').hidden = false;
