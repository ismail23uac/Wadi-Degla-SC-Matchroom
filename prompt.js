const q = new URLSearchParams(location.search);
const input = document.getElementById('v');
document.getElementById('m').textContent = q.get('m') || '';
input.value = q.get('d') || '';
input.focus();
input.select();
document.getElementById('f').addEventListener('submit', (e) => {
  e.preventDefault();
  window.wdPrompt.answer(input.value);
});
document.getElementById('cancel').addEventListener('click', () => window.wdPrompt.answer(null));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.wdPrompt.answer(null);
});
