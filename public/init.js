(function () {
  if (typeof globalThis === 'undefined') {
    if (typeof window !== 'undefined') {
      window.globalThis = window;
    } else if (typeof self !== 'undefined') {
      self.globalThis = self;
    } else if (typeof global !== 'undefined') {
      global.globalThis = global;
    }
  }

  if (typeof Array.prototype.at !== 'function') {
    Object.defineProperty(Array.prototype, 'at', {
      value: function (n) {
        'use strict';
        if (this == null) {
          throw new TypeError('Cannot convert undefined or null to object');
        }
        var obj = Object(this);
        var len = obj.length >>> 0;
        var index = Number(n);
        if (index !== index) {
          index = 0;
        } else {
          index =
            typeof Math.trunc === 'function'
              ? Math.trunc(index)
              : index < 0
                ? Math.ceil(index)
                : Math.floor(index);
        }
        if (index < 0) index += len;
        if (index < 0 || index >= len) return undefined;
        return obj[index];
      },
      writable: true,
      enumerable: false,
      configurable: true
    });
  }

  var preference = 'system';
  try {
    var saved = localStorage.getItem('air_theme_preference');
    if (saved === 'light' || saved === 'dark' || saved === 'system') {
      preference = saved;
    } else {
      localStorage.setItem('air_theme_preference', 'system');
    }
  } catch (error) {
    console.warn('Unable to initialize the theme preference.', error);
    preference = 'system';
  }
  var prefersDark =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true;
  document.documentElement.dataset.theme =
    preference === 'system' ? (prefersDark ? 'dark' : 'light') : preference;

  var fontLink = document.getElementById('google-fonts-stylesheet');
  if (fontLink && fontLink.media !== 'all') {
    if (fontLink.sheet) {
      fontLink.media = 'all';
    } else {
      fontLink.addEventListener('load', function () {
        fontLink.media = 'all';
      });
    }
  }
})();

window.addEventListener('beforeinstallprompt', function (e) {
  e.preventDefault();
  window.__deferredInstallPrompt = e;
});

(function () {
  var supportsModernCss =
    typeof window !== 'undefined' &&
    typeof window.CSS !== 'undefined' &&
    typeof window.CSS.supports === 'function' &&
    window.CSS.supports('color', 'color-mix(in srgb, red, blue)') &&
    window.CSS.supports('selector(:is(*))');

  if (supportsModernCss) return;

  try {
    document.documentElement.dataset.legacyCss = '1';
  } catch (e) {}

  function showLegacyNotice() {
    if (!document.body || document.getElementById('ams-legacy-browser-banner')) return;
    var dismissed = false;
    try {
      dismissed = sessionStorage.getItem('ams_legacy_banner_dismissed') === '1';
    } catch (e) {}
    if (dismissed) return;

    var banner = document.createElement('div');
    banner.id = 'ams-legacy-browser-banner';
    banner.setAttribute('role', 'status');
    banner.style.cssText =
      'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;' +
      'background:#0f172a;color:#f8fafc;border:1px solid #f59e0b;border-radius:12px;' +
      'padding:12px 14px;font-family:system-ui,-apple-system,sans-serif;font-size:12px;' +
      'line-height:1.45;box-shadow:0 10px 25px rgba(0,0,0,0.45);display:flex;' +
      'align-items:flex-start;justify-content:space-between;gap:10px;';

    var text = document.createElement('span');
    text.textContent =
      'Versi browser/Android System WebView perangkat ini sudah lama (disarankan Chrome/WebView 111+). Beberapa warna atau tampilan mungkin kurang rapi — perbarui Chrome atau Android System WebView melalui Play Store.';

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Tutup';
    btn.style.cssText =
      'flex-shrink:0;background:#f59e0b;color:#0f172a;border:0;border-radius:8px;' +
      'padding:6px 10px;font-size:12px;font-weight:700;cursor:pointer;';
    btn.onclick = function () {
      try {
        sessionStorage.setItem('ams_legacy_banner_dismissed', '1');
      } catch (e) {}
      if (banner.parentNode) banner.parentNode.removeChild(banner);
    };

    banner.appendChild(text);
    banner.appendChild(btn);
    document.body.appendChild(banner);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', showLegacyNotice);
  } else {
    showLegacyNotice();
  }
})();
