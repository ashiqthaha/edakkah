(() => {
  const key = 'edakkah.appearance.v1';
  let studio = false;
  try { studio = localStorage.getItem(key) === 'studio'; } catch {}
  const apply = () => {
    if (studio) document.documentElement.dataset.skin = 'studio';
    else delete document.documentElement.dataset.skin;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', studio ? '#303d47' : '#0b0c10');
  };
  apply();
  document.addEventListener('DOMContentLoaded', () => {
    const select = document.getElementById('deckSkin');
    select.value = studio ? 'studio' : 'classic';
    select.addEventListener('change', () => {
      studio = select.value === 'studio';
      apply();
      try { localStorage.setItem(key, studio ? 'studio' : 'classic'); } catch {}
    });
  });
})();
