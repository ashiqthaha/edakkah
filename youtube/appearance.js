(() => {
  const key = 'edakkah.appearance.v1';
  const colors = {classic:'#0b0c10', studio:'#303d47', rock:'#101a2d'};
  let skin = 'classic';
  try {
    const saved = localStorage.getItem(key);
    if (Object.hasOwn(colors, saved)) skin = saved;
  } catch {}
  const apply = () => {
    if (skin === 'classic') delete document.documentElement.dataset.skin;
    else document.documentElement.dataset.skin = skin;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors[skin]);
  };
  apply();
  document.addEventListener('DOMContentLoaded', () => {
    const select = document.getElementById('deckSkin');
    select.value = skin;
    select.addEventListener('change', () => {
      if (!Object.hasOwn(colors, select.value)) return;
      skin = select.value;
      apply();
      try { localStorage.setItem(key, skin); } catch {}
    });
  });
})();
