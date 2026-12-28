// Login: envía credenciales a /api/auth/login y redirige (admin/owner -> /admin, resto -> /).
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('login-form');
  if (!form) return;
  const errorEl = document.getElementById('login-error');
  let labels = { invalid: 'Credenciales incorrectas o usuario inactivo.', connection: 'Error de conexión' };
  const dataEl = document.getElementById('login-data');
  if (dataEl) {
    try { labels = Object.assign(labels, JSON.parse(dataEl.textContent || '{}')); } catch (e) { /* ignore */ }
  }
  const showError = (msg) => {
    if (errorEl) {
      errorEl.textContent = msg;
      errorEl.classList.remove('hidden');
    } else {
      alert(msg);
    }
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = form.querySelector('input[name="email"]').value.trim();
    const password = form.querySelector('input[name="password"]').value;
    if (!email || !password) return;
    if (errorEl) errorEl.classList.add('hidden');
    const btn = form.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
        credentials: 'include',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        showError(data.error || labels.invalid);
        return;
      }
      const data = await res.json();
      const role = data.user && data.user.role;
      window.location.href = (role === 'admin' || role === 'owner') ? '/admin' : '/';
    } catch (err) {
      showError(labels.connection);
    } finally {
      if (btn) btn.disabled = false;
    }
  });
});
