// Small progressive enhancements; every page works without JavaScript.
document.addEventListener('submit', (event) => {
  const message = event.target.dataset.confirm;
  if (message && !window.confirm(message)) event.preventDefault();
});
document.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-confirm]');
  if (link && !window.confirm(link.dataset.confirm)) event.preventDefault();
});
document.addEventListener('DOMContentLoaded', () => {
  const filter = document.getElementById('filter');
  if (filter) filter.addEventListener('change', () => filter.form.submit());
  const search = document.getElementById('search');
  if (search) {
    // Keep the cursor at the end of the search text after a reload.
    search.setSelectionRange(search.value.length, search.value.length);
  }
});
