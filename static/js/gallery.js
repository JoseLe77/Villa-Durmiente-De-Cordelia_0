// Galería: lightbox con navegación por botones y teclado (port de gallery.component.ts).
(function () {
  let images = [];
  const dataEl = document.getElementById('gallery-data');
  if (dataEl) {
    try { images = JSON.parse(dataEl.textContent || '[]') || []; } catch (e) { images = []; }
  }
  const lightbox = document.getElementById('lightbox');
  const backdrop = document.getElementById('lightbox-backdrop');
  const imageEl = document.getElementById('lightbox-image');
  const counterEl = document.getElementById('lightbox-counter');
  if (!lightbox || !backdrop || !imageEl || !counterEl) return;

  let active = null;
  let lastTrigger = null;

  function render() {
    if (active === null || !images.length) {
      lightbox.classList.add('hidden');
      return;
    }
    const item = images[active];
    imageEl.src = item.url;
    if (item.srcset) imageEl.setAttribute('srcset', item.srcset);
    else imageEl.removeAttribute('srcset');
    if (item.width) imageEl.setAttribute('width', item.width);
    else imageEl.removeAttribute('width');
    if (item.height) imageEl.setAttribute('height', item.height);
    else imageEl.removeAttribute('height');
    imageEl.alt = item.alt || '';
    counterEl.textContent = (active + 1) + ' / ' + images.length;
    lightbox.classList.remove('hidden');
  }

  function open(index) {
    lastTrigger = document.activeElement;
    active = index;
    render();
    const closeBtn = document.getElementById('lightbox-close');
    if (closeBtn) closeBtn.focus();
  }
  function close() {
    active = null;
    render();
    if (lastTrigger && lastTrigger.focus) lastTrigger.focus();
    lastTrigger = null;
  }
  function prev() {
    if (active === null) return;
    active = (active - 1 + images.length) % images.length;
    render();
  }
  function next() {
    if (active === null) return;
    active = (active + 1) % images.length;
    render();
  }

  document.querySelectorAll('[data-gallery-index]').forEach((btn) => {
    btn.addEventListener('click', () => open(Number(btn.dataset.galleryIndex)));
  });

  backdrop.addEventListener('click', close);
  document.getElementById('lightbox-close').addEventListener('click', close);
  document.getElementById('lightbox-prev').addEventListener('click', (event) => {
    event.stopPropagation();
    prev();
  });
  document.getElementById('lightbox-next').addEventListener('click', (event) => {
    event.stopPropagation();
    next();
  });
  imageEl.addEventListener('click', (event) => event.stopPropagation());

  document.addEventListener('keydown', (event) => {
    if (active === null) return;
    if (event.key === 'Escape') close();
    if (event.key === 'ArrowLeft') { event.stopPropagation(); prev(); }
    if (event.key === 'ArrowRight') { event.stopPropagation(); next(); }
  });
})();
