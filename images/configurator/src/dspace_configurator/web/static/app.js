// Small progressive enhancements; every page works without JavaScript.
document.addEventListener('submit', (event) => {
  const message = event.target.dataset.confirm;
  if (message && !window.confirm(message)) { event.preventDefault(); return; }
  event.target.dataset.submitting = '1';
});
document.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-confirm]');
  if (link && !window.confirm(link.dataset.confirm)) event.preventDefault();
  const reveal = event.target.closest('button[data-reveal]');
  if (reveal) {
    const input = document.getElementById(reveal.dataset.reveal);
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    reveal.textContent = show ? document.body.dataset.hide : document.body.dataset.show;
  }
});

// Unsaved changes: mark the changed fields, show the note, warn before leaving.
function initialValue(el) {
  return (el.type === 'checkbox' || el.type === 'radio') ? el.defaultChecked : el.defaultValue;
}
function currentValue(el) {
  return (el.type === 'checkbox' || el.type === 'radio') ? el.checked : el.value;
}
function selectChanged(el) {
  return Array.from(el.options).some((o) => o.selected !== o.defaultSelected);
}
function refresh(form) {
  let dirty = false;
  form.querySelectorAll('[data-field]').forEach((box) => {
    const changed = Array.from(box.querySelectorAll('input:not([type=hidden]), select, textarea')).some((el) =>
      el.tagName === 'SELECT' ? selectChanged(el) : currentValue(el) !== initialValue(el));
    box.classList.toggle('is-dirty', changed);
    dirty = dirty || changed;
  });
  if (!form.querySelector('[data-field]')) {
    dirty = Array.from(form.querySelectorAll('textarea, input:not([type=hidden])')).some((el) => currentValue(el) !== initialValue(el));
  }
  form.classList.toggle('dirty', dirty);
}
document.addEventListener('DOMContentLoaded', () => {
  const tracked = document.querySelectorAll('form[data-track]');
  tracked.forEach((form) => {
    form.addEventListener('input', () => refresh(form));
    form.addEventListener('change', () => refresh(form));
  });
  window.addEventListener('beforeunload', (event) => {
    const dirty = Array.from(tracked).some((f) => f.classList.contains('dirty') && !f.dataset.submitting);
    if (dirty) { event.preventDefault(); event.returnValue = document.body.dataset.unsaved; }
  });
  document.querySelectorAll('select[data-autosubmit]').forEach((s) => s.addEventListener('change', () => s.form.submit()));
  const search = document.getElementById('sq');
  if (search) search.setSelectionRange(search.value.length, search.value.length);
});

// Finish page: copy a command to the clipboard (127.0.0.1 is a secure context).
document.querySelectorAll('button[data-copy]').forEach((button) => {
  if (!navigator.clipboard) return;
  button.hidden = false;
  button.addEventListener('click', () => {
    const text = document.getElementById(button.dataset.copy).textContent;
    navigator.clipboard.writeText(text).then(() => {
      const label = button.textContent;
      button.textContent = button.dataset.copied;
      setTimeout(() => { button.textContent = label; }, 1500);
    }, () => { window.getSelection().selectAllChildren(document.getElementById(button.dataset.copy)); });
  });
});
