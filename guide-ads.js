(() => {
  if (window.location.origin !== 'https://itshaysus.github.io') return;

  const banner = document.getElementById('guide-ad');
  const unit = banner.querySelector('.adsbygoogle');
  const bannerSpace = matchMedia('(min-width: 1280px)');
  const storageKey = 'loteria-kofi-supporter';
  let sdkRequested = false;
  let sdkLoaded = false;
  let unitRequested = false;

  function syncBanner() {
    let supporter = false;
    try {
      supporter = localStorage.getItem(storageKey) === 'true';
    } catch {}
    const eligible = bannerSpace.matches && !supporter && navigator.onLine;
    banner.hidden = !(sdkLoaded && eligible);
    if (!eligible || unitRequested || document.visibilityState !== 'visible') return;

    if (!sdkLoaded) {
      loadSdk();
      return;
    }

    unitRequested = true;
    try {
      window.adsbygoogle.push({});
    } catch (error) {
      unit.hidden = true;
      console.warn('[ads] Could not request the guide ad:', error);
    }
  }

  function loadSdk() {
    if (sdkRequested) return;
    sdkRequested = true;
    window.adsbygoogle = window.adsbygoogle || [];

    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${unit.dataset.adClient}`;
    script.addEventListener('load', () => {
      sdkLoaded = true;
      syncBanner();
    }, { once: true });
    document.head.append(script);
  }

  bannerSpace.addEventListener('change', syncBanner);
  window.addEventListener('online', syncBanner);
  window.addEventListener('offline', syncBanner);
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) syncBanner();
  });
  document.addEventListener('visibilitychange', syncBanner);
  syncBanner();
})();
