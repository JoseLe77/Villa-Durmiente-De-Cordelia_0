// Reseñas: selector de estrellas y envío de nueva reseña (port de reviews.component.ts).
(function () {
  function init() {
    const authorEl = document.getElementById('review-author');
    const lastNameEl = document.getElementById('review-last-name');
    const emailEl = document.getElementById('review-email');
    const textEl = document.getElementById('review-text');
    const starsWrap = document.getElementById('review-stars');
    const submitBtn = document.getElementById('review-submit');
    const successEl = document.getElementById('review-success');
    const errorEl = document.getElementById('review-error');
    if (!authorEl || !emailEl || !textEl || !starsWrap || !submitBtn) return;

    let rating = 5;
    let submitting = false;
    const lang = getLang();
    let errorLabel = 'No se pudo enviar la reseña.';
    const dataEl = document.getElementById('reviews-data');
    if (dataEl) {
      try { errorLabel = JSON.parse(dataEl.textContent || '{}').error || errorLabel; } catch (e) { /* ignore */ }
    }

    function renderStars() {
      starsWrap.querySelectorAll('[data-star]').forEach((btn) => {
        const star = Number(btn.dataset.star);
        const span = btn.querySelector('span');
        if (!span) return;
        span.classList.toggle('text-earth-clay', star <= rating);
        span.classList.toggle('text-earth/30', star > rating);
      });
    }

    function canSubmit() {
      return Boolean(
        authorEl.value.trim() &&
        emailEl.value.trim() &&
        textEl.value.trim().length >= 2 &&
        !submitting
      );
    }

    function updateButton() {
      submitBtn.disabled = !canSubmit();
    }

    starsWrap.querySelectorAll('[data-star]').forEach((btn) => {
      btn.addEventListener('click', () => {
        rating = Number(btn.dataset.star);
        renderStars();
      });
    });

    [authorEl, emailEl, textEl, lastNameEl].forEach((el) => {
      if (el) el.addEventListener('input', updateButton);
    });

    submitBtn.addEventListener('click', async () => {
      if (!canSubmit()) return;
      submitting = true;
      updateButton();
      if (successEl) successEl.classList.add('hidden');
      if (errorEl) errorEl.classList.add('hidden');
      try {
        const res = await fetch('/api/reviews', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            author: authorEl.value.trim(),
            authorLastName: lastNameEl ? lastNameEl.value.trim() : '',
            authorEmail: emailEl.value.trim().toLowerCase(),
            rating,
            text: textEl.value.trim(),
            lang,
          }),
        });
        if (!res.ok) throw new Error('error');
        textEl.value = '';
        authorEl.value = '';
        if (lastNameEl) lastNameEl.value = '';
        emailEl.value = '';
        rating = 5;
        renderStars();
        if (successEl) successEl.classList.remove('hidden');
      } catch (e) {
        if (errorEl) {
          errorEl.textContent = errorLabel;
          errorEl.classList.remove('hidden');
        }
      } finally {
        submitting = false;
        updateButton();
      }
    });

    renderStars();
    updateButton();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
