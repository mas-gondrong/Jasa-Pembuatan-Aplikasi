// share.js — popup "Bagikan" di bottom navigation halaman beranda.
// Share intents (WhatsApp / Facebook / Twitter / Telegram / Email) + Salin Link
// + Web Share API native ("Bagikan via Aplikasi Lain..." — muncul otomatis kalau
// browser support, mis. Chrome Android / Safari iOS).
(function () {
  const overlay = document.getElementById('share-overlay');
  if (!overlay) return;
  const navBagikan = document.getElementById('nav-bagikan');
  const btnClose   = document.getElementById('share-close');
  const btnNative  = document.getElementById('share-native');
  const grid       = overlay.querySelector('.share-grid');

  // Data yang dibagikan: URL halaman aktif + judul + teks ajakan.
  function dataBagikan() {
    const url   = window.location.href;
    const title = document.title || 'Jasa Pembuatan Aplikasi UMKM';
    const text  = 'Yuk buat aplikasi/website untuk UMKM Anda! 👉 ';
    return { url, title, text };
  }
  const enc = encodeURIComponent;

  // Bangun URL intent share per platform.
  function intents() {
    const { url, title, text } = dataBagikan();
    return {
      wa: 'https://wa.me/?text=' + enc(text + url),
      fb: 'https://www.facebook.com/sharer/sharer.php?u=' + enc(url),
      tw: 'https://twitter.com/intent/tweet?text=' + enc(title) + '&url=' + enc(url),
      tg: 'https://t.me/share/url?url=' + enc(url) + '&text=' + enc(title),
      em: 'mailto:?subject=' + enc(title) + '&body=' + enc(text + url)
    };
  }

  function buka() {
    overlay.classList.add('aktif');
    overlay.setAttribute('aria-hidden', 'false');
    // Tombol native share hanya tampil jika browser mendukung Web Share API.
    btnNative.hidden = !(navigator.share && navigator.canShare);
  }
  function tutup() {
    overlay.classList.remove('aktif');
    overlay.setAttribute('aria-hidden', 'true');
  }

  if (navBagikan) {
    navBagikan.addEventListener('click', (e) => { e.preventDefault(); buka(); });
  }
  if (btnClose) btnClose.addEventListener('click', tutup);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) tutup(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') tutup(); });

  // Fallback salin untuk browser tanpa Clipboard API.
  function fallbackCopy(url, cb) {
    const ta = document.createElement('textarea');
    ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.focus(); ta.select();
    try { document.execCommand('copy'); cb(); } catch (e) {}
    document.body.removeChild(ta);
  }

  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('.share-btn');
    if (!btn) return;
    const key = btn.dataset.share;
    if (key === 'copy') {
      const { url } = dataBagikan();
      const span = btn.querySelector('span');
      const lama  = span.textContent;
      const done  = () => {
        span.textContent = 'Tersalin!';
        btn.classList.add('tersalin');
        setTimeout(() => { span.textContent = lama; btn.classList.remove('tersalin'); }, 1500);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done).catch(() => fallbackCopy(url, done));
      } else {
        fallbackCopy(url, done);
      }
      return;
    }
    const map = intents();
    if (map[key]) window.open(map[key], '_blank', 'noopener,noreferrer');
  });

  if (btnNative) {
    btnNative.addEventListener('click', async () => {
      const { url, title, text } = dataBagikan();
      try {
        await navigator.share({ title, text, url });
      } catch (e) { /* user batal / error — diam */ }
    });
  }
})();
