(() => {
  const measurementId = 'G-GL3CCWJNYQ';
  const basePath = '/loteria';
  const isProductionPage = location.protocol === 'https:'
    && location.hostname === 'itshaysus.github.io'
    && (location.pathname === basePath || location.pathname.startsWith(`${basePath}/`));

  if (!isProductionPage) return;

  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    window.dataLayer.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', measurementId, {
    page_location: `${location.origin}${location.pathname}`,
    page_referrer: document.referrer ? new URL(document.referrer).origin : '',
  });

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
  script.addEventListener('error', () => {
    console.warn('[analytics] Google tag could not be loaded.');
  }, { once: true });
  document.head.append(script);

  window.LoteriaAnalytics = {
    track(name, parameters = {}) {
      window.gtag('event', name, parameters);
    },
  };
})();
