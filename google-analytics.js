(() => {
  const measurementId = 'G-GL3CCWJNYQ';
  const disableKey = `ga-disable-${measurementId}`;
  const consentKey = 'loteria-analytics-consent';
  const reloadKey = 'loteria-analytics-update-reload';
  const basePath = '/loteria';
  const isGamePage = [basePath, `${basePath}/`, `${basePath}/index.html`].includes(location.pathname);
  const isPrivacyPage = location.pathname === `${basePath}/privacy.html`;
  if (location.origin !== 'https://itshaysus.github.io' || (!isGamePage && !isPrivacyPage)) return;

  const notice = document.getElementById('analytics-notice');
  const preferences = document.querySelectorAll('[data-analytics-preferences]');
  const choiceButtons = document.querySelectorAll('[data-analytics-choice]');
  const statusLabels = document.querySelectorAll('[data-analytics-status]');
  const advertisingConsent = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
  let consent;
  let tagRequested = false;
  let tagLoaded = false;
  let pageViewSent = isGamePage && consumeUpdateReload();

  function readConsent() {
    try {
      return localStorage.getItem(consentKey);
    } catch {
      return null;
    }
  }

  function consumeUpdateReload() {
    try {
      const expiresAt = Number(sessionStorage.getItem(reloadKey));
      sessionStorage.removeItem(reloadKey);
      return expiresAt > Date.now() && performance.getEntriesByType('navigation')[0]?.type === 'reload';
    } catch {
      return false;
    }
  }

  function campaignData() {
    const params = new URLSearchParams(location.search);
    const fields = {
      utm_source: 'campaign_source',
      utm_medium: 'campaign_medium',
      utm_campaign: 'campaign_name',
      utm_id: 'campaign_id',
    };
    const campaign = {};
    for (const [parameter, field] of Object.entries(fields)) {
      const value = params.get(parameter)?.trim();
      if (value && /^[a-z0-9][a-z0-9._ -]{0,79}$/i.test(value)) campaign[field] = value;
    }
    return campaign;
  }

  function sendPageView() {
    if (consent !== 'granted' || !tagLoaded || pageViewSent) return;
    pageViewSent = true;
    window.gtag('event', 'page_view');
  }

  function loadTag() {
    tagRequested = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', { ...advertisingConsent, analytics_storage: 'denied' });
    window.gtag('consent', 'update', { analytics_storage: 'granted' });
    window.gtag('js', new Date());
    window.gtag('config', measurementId, {
      ...campaignData(),
      page_location: `${location.origin}${location.pathname}`,
      page_referrer: document.referrer ? new URL(document.referrer).origin : '',
      send_page_view: false,
      cookie_path: `${basePath}/`,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });

    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
    script.addEventListener('load', () => {
      tagLoaded = true;
      sendPageView();
    }, { once: true });
    script.addEventListener('error', () => {
      console.warn('[analytics] Google tag could not be loaded.');
    }, { once: true });
    document.head.append(script);
  }

  function syncConsent(value) {
    const next = value === 'granted' || value === 'denied' ? value : null;
    if (next === consent) return;
    consent = next;
    const allowed = consent === 'granted';
    const status = allowed ? 'Analítica activada.' : 'Analítica desactivada.';
    for (const label of statusLabels) label.textContent = status;
    if (notice) notice.hidden = consent !== null;

    if (!isGamePage) return;
    window[disableKey] = !allowed;
    if (tagRequested) {
      window.gtag('consent', 'update', { analytics_storage: allowed ? 'granted' : 'denied' });
      sendPageView();
    } else if (allowed) {
      loadTag();
    }
  }

  for (const panel of preferences) panel.hidden = false;
  for (const button of choiceButtons) {
    button.addEventListener('click', () => {
      const fromNotice = notice?.contains(button);
      const value = button.dataset.analyticsChoice;
      try {
        localStorage.setItem(consentKey, value);
      } catch {
        // Apply the choice for this visit when browser storage is unavailable.
      }
      syncConsent(value);
      if (fromNotice) document.querySelector('#game-screen:not([hidden]) .brand h1, #install-guide:not([hidden]) h1')?.focus();
    });
  }
  window.addEventListener('storage', event => {
    if (event.key === consentKey || event.key === null) syncConsent(readConsent());
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) syncConsent(readConsent());
  });
  syncConsent(readConsent());

  if (isGamePage) {
    window.LoteriaAnalytics = {
      track(name, parameters = {}) {
        if (consent === 'granted') window.gtag('event', name, parameters);
      },
      prepareForUpdateReload() {
        if (consent !== 'granted' || !pageViewSent) return;
        try {
          sessionStorage.setItem(reloadKey, String(Date.now() + 30000));
        } catch {
          // Reloads still work when browser storage is unavailable.
        }
      },
    };
  }
})();
