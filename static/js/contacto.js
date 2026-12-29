// Contacto: envío del formulario a /api/contacto (port de contacto.component.ts).
(function () {
  function init() {
    const form = document.getElementById('contact-form');
    if (!form) return;
    const nombre = document.getElementById('contact-nombre');
    const email = document.getElementById('contact-email');
    const telefono = document.getElementById('contact-telefono');
    const asunto = document.getElementById('contact-asunto');
    const mensaje = document.getElementById('contact-mensaje');
    const submit = document.getElementById('contact-submit');
    const errorEl = document.getElementById('contact-error');
    const successEl = document.getElementById('contact-success');
    let labels = { enviando: 'Enviando...', enviar: 'Enviar', error: 'No se pudo enviar el mensaje.', subject: 'Consulta desde la web' };
    const dataEl = document.getElementById('contacto-data');
    if (dataEl) {
      try { labels = Object.assign(labels, JSON.parse(dataEl.textContent || '{}')); } catch (e) { /* ignore */ }
    }
    let enviando = false;

    function valid() {
      return Boolean(nombre.value.trim() && email.value.trim() && asunto.value.trim() && mensaje.value.trim());
    }
    function update() {
      submit.disabled = enviando || !valid();
      submit.textContent = enviando ? labels.enviando : labels.enviar;
    }
    [nombre, email, telefono, asunto, mensaje].forEach((el) => el.addEventListener('input', update));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (enviando || !valid()) return;
      enviando = true;
      if (successEl) successEl.classList.add('hidden');
      if (errorEl) errorEl.classList.add('hidden');
      update();
      try {
        const res = await fetch('/api/contacto', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: nombre.value.trim(),
            email: email.value.trim(),
            phone: telefono ? telefono.value.trim() : '',
            subject: asunto.value.trim(),
            message: mensaje.value.trim(),
          }),
        });
        if (!res.ok) {
          let data = null;
          try { data = await res.json(); } catch (err) { /* ignore */ }
          throw new Error((data && data.error) || labels.error);
        }
        if (successEl) successEl.classList.remove('hidden');
        nombre.value = '';
        email.value = '';
        if (telefono) telefono.value = '';
        asunto.value = '';
        mensaje.value = '';
      } catch (err) {
        if (errorEl) {
          errorEl.textContent = (err && err.message) || labels.error;
          errorEl.classList.remove('hidden');
        }
      } finally {
        enviando = false;
        update();
      }
    });
    update();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
