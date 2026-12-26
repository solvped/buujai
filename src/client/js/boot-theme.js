(function () {
  try {
    var pref = localStorage.getItem('buujai.theme.v1');
    var dark =
      pref === 'dark' ||
      (pref !== 'light' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-bs-theme', dark ? 'dark' : 'light');
  } catch (e) {
    /* storage/matchMedia unavailable: keep the light fallback */
  }
})();
