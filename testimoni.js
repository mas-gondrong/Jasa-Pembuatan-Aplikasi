// testimoni.js — halaman testimoni full-screen: form + daftar testimoni klien.
// Dimuat oleh index.html lewat <script type="module" src="testimoni.js"></script>.
//
// GERBANG LOGIN: MEMBACA testimoni bebas tanpa login; MENGIRIM testimoni wajib
// login dengan Gmail (Google Sign-In via auth-pengunjung.js). Saat pengunjung
// menekan "Kirim Testimoni" saat belum login -> muncul modal "Login Dulu" +
// tombol Masuk dengan Google; setelah login sukses testimoni langsung terkirim.
//
// - Form testimoni: nama (otomatis terisi dari profil Google), rating bintang
//   1-5, pesan. Disimpan ke node "testimoni/$uid" — kunci = UID akun Google
//   pengunjung (satu testimoni per akun; kirim ulang = menimpa testimoni lama
//   milik akun yang sama).
// - Daftar testimoni: avatar lingkaran berwarna + inisial nama, bintang 1-5,
//   waktu relatif ("1 jam lalu"), diurutkan terbaru di atas.
//
// Catatan: rules Firebase versi baru — testimoni read publik, write owner
// NON-ANONIM (auth.uid === $id). Lihat database.rules.json.

import {
  db, auth, sudahLoginGmail, userPengunjung, mintaLoginGoogle, KUNCI_LANJUT
} from "./auth-pengunjung.js";
import {
  ref, set, onValue
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import {
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

// ====== Elemen UI ======
const overlay     = document.getElementById('testimoni-overlay');
const btnBuka     = document.getElementById('drawer-testimoni');
const btnTutup    = document.getElementById('testimoni-close');
const form        = document.getElementById('testimoni-form');
const inputNama   = document.getElementById('testimoni-nama');
const inputTeks   = document.getElementById('testimoni-teks');
const bintangWrap = document.getElementById('testimoni-bintang');
const statusEl    = document.getElementById('testimoni-status');
const listEl      = document.getElementById('testimoni-list');

let rating = 0;

// ====== Bintang 1-5 (interaktif) ======
function bangunBintang() {
  bintangWrap.innerHTML = "";
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bintang-btn';
    b.dataset.nilai = i;
    b.setAttribute('aria-label', i + ' bintang');
    b.innerHTML = '<i class="fa-solid fa-star"></i>';
    b.addEventListener('click', () => { rating = i; segarkanBintang(); });
    b.addEventListener('mouseenter', () => sorotBintang(i));
    b.addEventListener('mouseleave', () => segarkanBintang());
    bintangWrap.appendChild(b);
  }
}
function segarkanBintang() {
  bintangWrap.querySelectorAll('.bintang-btn').forEach(b => {
    b.classList.toggle('nyala', Number(b.dataset.nilai) <= rating);
    b.classList.remove('sorot');
  });
}
function sorotBintang(n) {
  bintangWrap.querySelectorAll('.bintang-btn').forEach(b => {
    b.classList.toggle('sorot', Number(b.dataset.nilai) <= n);
  });
}
bangunBintang();

// ====== Buka / tutup overlay ======
function bukaOverlay() {
  overlay.classList.add('aktif');
  overlay.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  segarkanHintLogin();
}
function tutupOverlay() {
  overlay.classList.remove('aktif');
  overlay.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
}

// Petunjuk di form: baca testimoni bebas, kirim wajib login Gmail.
function segarkanHintLogin() {
  if (sudahLoginGmail()) {
    // Sudah login -> sembunyikan hint (biarkan status submit tampil nanti).
    if (statusEl.classList.contains('info')) statusEl.hidden = true;
  } else {
    tampilStatus('Membaca testimoni bebas tanpa login. Untuk MENGIRIM testimoni, login dulu dengan Gmail ya. 😊', 'info');
  }
}

if (btnBuka) {
  btnBuka.addEventListener('click', (e) => { e.preventDefault(); bukaOverlay(); });
}
if (btnTutup) btnTutup.addEventListener('click', tutupOverlay);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && overlay.classList.contains('aktif')) tutupOverlay();
});

// ====== Avatar warna + inisial ======
function warnaDariNama(nama) {
  let h = 0;
  const s = String(nama || '?');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return 'hsl(' + h + ', 65%, 45%)';
}
function inisialDariNama(nama) {
  const t = String(nama || '?').trim();
  if (!t) return '?';
  return t.charAt(0).toUpperCase();
}

// ====== Waktu relatif ======
function waktuRelatif(ms) {
  if (!ms) return '';
  const diff = Date.now() - ms;
  const dtk = Math.floor(diff / 1000);
  if (dtk < 60) return 'Barusan';
  const mnt = Math.floor(dtk / 60);
  if (mnt < 60) return mnt + ' menit lalu';
  const jam = Math.floor(dtk / 60);
  if (jam < 24) return jam + ' jam lalu';
  const hr = Math.floor(jam / 24);
  if (hr < 7) return hr + ' hari lalu';
  const mg = Math.floor(hr / 7);
  if (mg < 4) return mg + ' minggu lalu';
  return new Date(ms).toLocaleDateString("id-ID", { day: '2-digit', month: 'short', year: 'numeric' });
}

// ====== Bintang tetap (untuk daftar) ======
function bintangTetap(n) {
  let html = '';
  for (let i = 1; i <= 5; i++) {
    html += '<i class="fa-' + (i <= n ? 'solid' : 'regular') + ' fa-star"></i>';
  }
  return html;
}

// ====== Render daftar testimoni ======
function renderDaftar(snap) {
  const data = snap.val() || {};
  const arr = Object.values(data).filter(t => t && t.nama && t.teks);
  arr.sort((a, b) => (b.waktu || 0) - (a.waktu || 0));

  if (arr.length === 0) {
    listEl.innerHTML = '<p class="testimoni-kosong">Jadilah yang pertama memberi testimoni! 🌟</p>';
    return;
  }

  listEl.innerHTML = "";
  arr.forEach(t => {
    const card = document.createElement('div');
    card.className = 'testimoni-card';

    const avatar = document.createElement('div');
    avatar.className = 'testimoni-avatar';
    avatar.style.background = warnaDariNama(t.nama);
    avatar.textContent = inisialDariNama(t.nama);

    const body = document.createElement('div');
    body.className = 'testimoni-card-body';

    const head = document.createElement('div');
    head.className = 'testimoni-card-head';
    const namaEl = document.createElement('strong');
    namaEl.textContent = t.nama;
    const waktuEl = document.createElement('span');
    waktuEl.className = 'testimoni-waktu';
    waktuEl.textContent = waktuRelatif(t.waktu);
    head.appendChild(namaEl);
    head.appendChild(waktuEl);

    const bintangEl = document.createElement('div');
    bintangEl.className = 'testimoni-bintang-tetap';
    bintangEl.innerHTML = bintangTetap(t.bintang || 0);

    const teksEl = document.createElement('p');
    teksEl.className = 'testimoni-teks';
    teksEl.textContent = t.teks;

    body.appendChild(head);
    body.appendChild(bintangEl);
    body.appendChild(teksEl);
    card.appendChild(avatar);
    card.appendChild(body);
    listEl.appendChild(card);
  });
}

// ====== Listener daftar testimoni (read publik via rules — tanpa login) ======
onValue(ref(db, 'testimoni'), (snap) => renderDaftar(snap), (err) => {
  console.warn("Listener testimoni gagal:", err.code, err.message);
  listEl.innerHTML =
    '<p class="testimoni-kosong">Belum bisa memuat testimoni. Pastikan rules Firebase ' +
    'sudah menambahkan node "testimoni" (lihat database.rules.json).</p>';
});

// ====== Submit form ======
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const nama = inputNama.value.trim().slice(0, 30);
  const teks = inputTeks.value.trim().slice(0, 300);
  if (!nama) { tampilStatus('Nama tidak boleh kosong.', 'error'); return; }
  if (!teks) { tampilStatus('Testimoni tidak boleh kosong.', 'error'); return; }
  if (rating < 1 || rating > 5) { tampilStatus('Pilih rating bintang 1-5.', 'error'); return; }

  // GERBANG LOGIN: kirim testimoni wajib login dengan Gmail. Belum login ->
  // modal "Login Dulu"; setelah login sukses, pengiriman dilanjutkan otomatis.
  if (!sudahLoginGmail()) {
    const userLogin = await mintaLoginGoogle(
      "Kirim testimoni hanya untuk pengunjung yang sudah login dengan Gmail — supaya testimoni terverifikasi dan bebas spam.",
      'testimoni'
    );
    if (!userLogin) {
      tampilStatus('Login dibatalkan — testimoni belum terkirim.', 'error');
      return;
    }
  }

  const user = userPengunjung();
  if (!user || user.isAnonymous) {
    tampilStatus('Sesi login belum siap. Coba beberapa detik lagi.', 'error');
    return;
  }

  tampilStatus('Mengirim...', 'info');
  const btn = form.querySelector('.testimoni-kirim');
  btn.disabled = true;
  try {
    // Kunci = UID akun Google -> satu testimoni per akun (kirim ulang menimpa).
    await set(ref(db, 'testimoni/' + user.uid), {
      nama, teks, bintang: rating, waktu: Date.now(), uid: user.uid
    });
    tampilStatus('Terima kasih! Testimoni Anda terkirim. 🌟', 'sukses');
    inputTeks.value = "";
    rating = 0;
    segarkanBintang();
  } catch (err) {
    let pesan = 'Gagal mengirim testimoni. ';
    if (err.code === 'PERMISSION_DENIED' || err.code === 'permission-denied') {
      pesan += 'Rules Firebase versi baru belum di-Publish, atau sesi login Gmail ' +
        'sudah berakhir. Buka Firebase Console → Realtime Database → Rules, tempel ' +
        'isi database.rules.json terbaru, lalu Publish.';
    } else {
      pesan += 'Kode error: ' + (err.code || 'tidak diketahui');
    }
    tampilStatus(pesan, 'error');
  } finally {
    btn.disabled = false;
  }
});

function tampilStatus(pesan, jenis) {
  statusEl.textContent = pesan;
  statusEl.className = 'testimoni-status ' + (jenis || 'info');
  statusEl.hidden = false;
}

// ====== Status login: prefill nama + lanjut otomatis setelah login redirect ======
onAuthStateChanged(auth, (user) => {
  // Nama otomatis dari profil Google (hanya bila kolom masih kosong — pengunjung
  // tetap bebas mengetik nama lain sebelum mengirim).
  if (user && !user.isAnonymous && user.displayName && !inputNama.value.trim()) {
    inputNama.value = String(user.displayName).trim().slice(0, 30);
  }

  // Lanjut otomatis setelah login via redirect (popup Google diblokir browser):
  // pengunjung tadinya menekan "Kirim Testimoni" -> buka lagi overlay testimoni.
  // (Isian form kosong setelah pindah halaman — pengunjung tinggal menulis ulang.)
  if (user && !user.isAnonymous) {
    try {
      if (sessionStorage.getItem(KUNCI_LANJUT) === 'testimoni') {
        sessionStorage.removeItem(KUNCI_LANJUT);
        bukaOverlay();
        tampilStatus('Login berhasil! Silakan tulis testimoni Anda. 🌟', 'sukses');
      }
    } catch (e) {}
  }
});
