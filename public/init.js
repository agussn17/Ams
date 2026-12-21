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
