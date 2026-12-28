// Helper de API: fetch con JSON.
async function api(path, options = {}) {
  const opts = { headers: { 'Content-Type': 'application/json' }, ...options };
  const res = await fetch(path, opts);
  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch (e) {}
    throw new Error((data && data.error) || ('HTTP ' + res.status));
  }
  if (res.status === 204) return null;
  return res.json();
}
