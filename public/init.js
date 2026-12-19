(function () {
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
  document.documentElement.dataset.theme =
    preference === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : preference;
})();

window.addEventListener('beforeinstallprompt', function (e) {
  e.preventDefault();
  window.__deferredInstallPrompt = e;
});
