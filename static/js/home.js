// Home: carrusel del hero y efecto máquina de escribir del título (port de home.component.ts).
(function () {
  let data = { heroCount: 0, heroTitle: '' };
  const dataEl = document.getElementById('home-data');
  if (dataEl) {
    try { data = JSON.parse(dataEl.textContent || '{}'); } catch (e) { /* ignore */ }
  }

  // Carrusel del hero
  const track = document.getElementById('hero-track');
  const count = Number(data.heroCount) || 0;
  let heroIndex = 0;
  function applyHero() {
    if (!track || count <= 0) return;
    const shift = heroIndex * (100 / count);
    track.style.transform = 'translateX(-' + shift + '%)';
  }
  applyHero();
  if (track && count > 1) {
    setInterval(() => {
      heroIndex = (heroIndex + 1) % count;
      applyHero();
    }, 6000);
  }

  // Efecto de escritura del título
  const titleEl = document.getElementById('hero-title');
  const cursorEl = document.getElementById('hero-cursor');
  function startTyping(title) {
    if (!titleEl || !cursorEl) return;
    const value = title || '';
    titleEl.textContent = '';
    cursorEl.classList.remove('hidden');
    cursorEl.style.display = '';
    if (!value || value === 'hero_title') {
      titleEl.textContent = value === 'hero_title' ? '' : value;
      cursorEl.style.display = 'none';
      return;
    }
    const reduce = typeof window !== 'undefined' && !!window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      titleEl.textContent = value;
      cursorEl.style.display = 'none';
      return;
    }
    let i = 0;
    const step = () => {
      if (i < value.length) {
        titleEl.textContent += value.charAt(i);
        i++;
        setTimeout(step, 70);
      } else {
        cursorEl.style.display = 'none';
      }
    };
    setTimeout(step, 400);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => startTyping(data.heroTitle));
  } else {
    startTyping(data.heroTitle);
  }
})();
