(() => {
  const storageKey = 'loteria-kofi-supporter';
  const supportButton = document.getElementById('btn-support');
  const claim = document.getElementById('btn-supporter');
  const supportStatus = document.getElementById('support-status');

  function syncSupporter(supporter) {
    supportButton.hidden = supporter;
    claim.hidden = supporter;
    supportStatus.textContent = supporter ? 'Gracias por apoyar. Los anuncios de la guía están ocultos.' : '';
  }

  let supporter = false;
  try {
    supporter = localStorage.getItem(storageKey) === 'true';
  } catch {}
  syncSupporter(supporter);

  claim.addEventListener('click', () => {
    try {
      localStorage.setItem(storageKey, 'true');
    } catch {}
    syncSupporter(true);
    supportStatus.focus();
  });
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) syncSupporter(event.newValue === 'true');
  });
})();
