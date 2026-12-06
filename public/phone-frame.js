// Telegram's iPhone browser exposes the real iOS build in its Mobile token.
(() => {
  const ua = navigator.userAgent;
  if (!/(iPhone|iPod)/.test(ua) || !(/Telegram/i.test(ua) || (/\bMobile\/(?!15E148\b)[A-Z0-9]+/i.test(ua) && /Safari\//.test(ua)))) return;
  const root = document.documentElement;
  root.dataset.telegramFrame = '';
  const mast = document.querySelector('body > .shell');
  if (!mast) return;
  const reserve = () => root.style.setProperty('--telegram-mast-height', mast.offsetHeight + 'px');
  reserve();
  root.dataset.telegramFixed = '';
  new ResizeObserver(reserve).observe(mast);
})();
