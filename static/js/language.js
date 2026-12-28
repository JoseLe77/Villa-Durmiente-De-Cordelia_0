// Alternador de idioma (es/en) basado en cookie vc_lang.
function setLang(lang) {
  document.cookie = 'vc_lang=' + lang + '; path=/';
  window.location.reload();
}

// Detecta enlaces con data-lang-toggle="es|en" y aplica el idioma actual.
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-lang-toggle]').forEach((el) => {
    if (!el.dataset.langToggle) {
      if (getLang() === 'es') el.href = el.getAttribute('href') + '?lang=es';
      else el.href = el.getAttribute('href') + '?lang=en';
    }
  });
});

function getLang() {
  const m = document.cookie.match(/(?:^|;\s*)vc_lang=([^;]+)/);
  return m ? m[1] : 'es';
}
