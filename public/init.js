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
