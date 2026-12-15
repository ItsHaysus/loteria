(() => {
  const SUPPORTER_KEY = 'loteria-kofi-supporter';
  const banner = document.getElementById('game-ad-banner');
  const claim = document.getElementById('btn-supporter');
  const supportStatus = document.getElementById('support-status');
  const { adHost, adSlot } = banner.dataset;
  const adClient = document.querySelector('meta[name="google-adsense-account"]')?.content;
  const configured = /^ca-pub-\d{16}$/.test(adClient) && /^\d+$/.test(adSlot)
    && window.location.protocol === 'https:' && window.location.hostname === adHost;
  const bannerSpace = window.matchMedia('(min-width: 1280px)');

  let supporter = false;
  try {
    supporter = localStorage.getItem(SUPPORTER_KEY) === 'true';
  } catch {}

  let playing = false;
  let sdkRequested = false;
  let sdkLoaded = false;
  let bannerUnit;

  function syncBanner() {
    const eligible = configured && bannerSpace.matches && !supporter;
    const showBanner = eligible && playing && navigator.onLine && document.visibilityState === 'visible';
    document.body.classList.toggle('ads-banner-enabled', eligible);
    banner.hidden = !(sdkLoaded && showBanner);
    if (!showBanner) return;
    if (!sdkLoaded) {
      loadSdk();
      return;
    }
    if (bannerUnit) return;

    bannerUnit = document.createElement('ins');
    bannerUnit.className = 'adsbygoogle';
    Object.assign(bannerUnit.dataset, { adClient, adSlot, adFormat: 'rectangle' });
    banner.prepend(bannerUnit);
    try {
      window.adsbygoogle.push({});
    } catch (error) {
      bannerUnit.hidden = true;
      console.warn('[ads] Could not request the banner:', error);
    }
  }

  function loadSdk() {
    if (sdkRequested) return;
    sdkRequested = true;
    window.adsbygoogle = window.adsbygoogle || [];

    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${adClient}`;
    script.addEventListener('load', () => {
      sdkLoaded = true;
      syncBanner();
    }, { once: true });
    document.head.append(script);
  }

  function syncSupporter() {
    claim.hidden = supporter;
    supportStatus.textContent = supporter ? 'Gracias por apoyar. Los anuncios están desactivados.' : '';
    syncBanner();
  }

  claim.addEventListener('click', () => {
    supporter = true;
    try {
      localStorage.setItem(SUPPORTER_KEY, 'true');
    } catch {}
    syncSupporter();
    supportStatus.focus();
  });
  window.addEventListener('storage', event => {
    if (event.key !== SUPPORTER_KEY && event.key !== null) return;
    supporter = event.newValue === 'true';
    syncSupporter();
  });
  bannerSpace.addEventListener('change', syncBanner);
  window.addEventListener('online', syncBanner);
  window.addEventListener('offline', syncBanner);
  document.addEventListener('visibilitychange', syncBanner);
  document.getElementById('support-settings').hidden = false;
  document.getElementById('btn-support').hidden = false;
  syncSupporter();

  window.LoteriaAds = {
    setPlaying(active) {
      playing = active;
      syncBanner();
    },
  };
})();
