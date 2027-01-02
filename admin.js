// admin.js — halaman admin untuk membalas chat pengunjung satu per satu.
// Dimuat oleh admin.html lewat <script type="module" src="admin.js"></script>.
//
// Login (2 cara):
//  1. GOOGLE (utama): tombol "Masuk dengan Google" — memakai Gmail ASLI admin.
//     Tidak perlu daftar akun manual: Firebase otomatis membuat user saat login
//     pertama kali. Hanya email di EMAIL_ADMIN_GOOGLE (lihat bawah) yang boleh
//     masuk dashboard; akun Google lain ditolak & dikeluarkan otomatis.
//  2. EMAIL + PASSWORD (cadangan): akun yang didaftarkan manual di Console.
//
// Akses database: UID admin (email/password lama) ATAU email Gmail asli admin
// ditempel ke database.rules.json supaya admin bisa baca semua percakapan;
// pengunjung anonim hanya akses percakapannya sendiri.
//
// Fitur:
//  - Nama pengunjung (info.nama) tampil di daftar sesi + avatar monogram. Pencarian
//    menelusuri nama juga.
//  - Notifikasi suara "ding-dong" (Web Audio, tanpa file) saat pesan baru dari
//    pengunjung, kecuali percakapan itu sedang dibuka admin. Hanya saat tab terbuka.
//    Banner "Aktifkan Suara" muncul sampai admin mengetuk sekali (unlock gesture).
//    Tombol bel di topbar untuk menyalakan/mematikan (teringat di localStorage).
//  - Auto-prune: node chat TANPA pesan yang idle >24 jam dihapus otomatis (paling
//    sering tiap 10 menit) supaya daftar sesi tidak penuh oleh pengunjung yang
//    sekadar buka chat tapi tidak jadi ngobrol.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getDatabase, ref, push, set, runTransaction, onValue
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

// ====== KONFIGURASI FIREBASE ======
const firebaseConfig = {
  apiKey: "AIzaSyA3C3BpjOrEA16sop2uIIo52pVvFtAyEDQ",
  authDomain: "jasa-pembuatan-aplikasi-batam.firebaseapp.com",
  databaseURL: "https://jasa-pembuatan-aplikasi-batam-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "jasa-pembuatan-aplikasi-batam",
  storageBucket: "jasa-pembuatan-aplikasi-batam.firebasestorage.app",
  messagingSenderId: "30894586214",
  appId: "1:30894586214:web:def6ccb3da69ebc26e30a7"
};

// Pakai DEFAULT app (sama dengan chat.js/testimoni.js) — path database+auth yang
// sudah terbukti jalan. Catatan: app bernama terpisah ("adminSession") justru
// bikin listener chats/ tidak mengirim data ke UI (koneksi database app bernama
// tidak selalu siap) -> daftar percakapan selalu 0. Isolasi admin vs pengunjung
// dilakukan lewat guard isAnonymous di onAuthStateChanged (lihat bawah), BUKAN
// lewat app terpisah.
const app  = initializeApp(firebaseConfig);
const db   = getDatabase(app);
const auth = getAuth(app);

// ====== EMAIL ADMIN GOOGLE (WAJIB DIISI SEBELUM PAKAI LOGIN GOOGLE) ======
// Ganti dengan alamat Gmail ASLI milik admin, contoh:
//     const EMAIL_ADMIN_GOOGLE = "budi.setiawan@gmail.com";
// Hanya akun Google dengan email persis ini yang boleh masuk dashboard.
// Akun Google lain yang mencoba login langsung ditolak dan dikeluarkan.
const EMAIL_ADMIN_GOOGLE = "GANTI-DENGAN-GMAIL-ASLI-ANDA@gmail.com";

function emailGoogleSudahDiisi() {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(EMAIL_ADMIN_GOOGLE.trim()) &&
         !/GANTI-DENGAN/i.test(EMAIL_ADMIN_GOOGLE);
}

// ====== Elemen UI ======
const loginOverlay = document.getElementById('login-overlay');
const loginForm    = document.getElementById('login-form');
const emailInput   = document.getElementById('email-input');
const passInput    = document.getElementById('password-input');
const loginErr     = document.getElementById('login-err');
const btnGoogle    = document.getElementById('btn-google');
const adminApp     = document.getElementById('admin-app');
const btnLogout    = document.getElementById('btn-logout');

const daftarSesi   = document.getElementById('daftar-sesi');
const totalSesi    = document.getElementById('total-sesi');
const searchInput  = document.getElementById('search-sesi');

const placeholder  = document.getElementById('chat-placeholder');
const chatAktif    = document.getElementById('chat-aktif');
const chatNama     = document.getElementById('chat-nama');
const chatIdEl     = document.getElementById('chat-id');
const chatMsgs     = document.getElementById('chat-msgs');
const inputBalas   = document.getElementById('input-balas');
const btnBalas     = document.getElementById('btn-balas');
const chatBack     = document.getElementById('chat-back');

let activeChatId = null;
let snapshotChats = {};
let filterText = "";
// (listenerTerpasang dihapus: listener dipasang ulang setiap login di onAuthStateChanged)

// ====== Notifikasi suara (Web Audio API) ======
let audioCtx = null;
let audioSiap = false;   // true setelah gesture unlock (login/banner/bel)
let suaraAktif = (localStorage.getItem('admin_suara') !== 'mati');  // default: NYALA

function bukaKunciAudio() {
  if (!audioCtx) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    } catch (e) { audioCtx = null; }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  audioSiap = true;
}

function bunyikanPing() {
  if (!suaraAktif) return;
  if (!audioSiap || !audioCtx) { tampilkanBannerJikaPerlu(); return; }  // belum unlock -> ingatkan
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  const t0 = audioCtx.currentTime;
  const mainkan = (freq, mulai, dur) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t0 + mulai);
    g.gain.linearRampToValueAtTime(0.22, t0 + mulai + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + mulai + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(t0 + mulai); o.stop(t0 + mulai + dur + 0.03);
  };
  mainkan(987.77, 0.00, 0.18);   // B5 — "ding"
  mainkan(659.25, 0.16, 0.32);   // E5 — "dong"
}

// ====== Banner "Aktifkan Suara" (mengingatkan gesture unlock) ======
const bannerSuara = document.createElement('div');
bannerSuara.className = 'banner-suara';
bannerSuara.setAttribute('role', 'button');
bannerSuara.tabIndex = 0;
bannerSuara.innerHTML = '<i class="fa-solid fa-bell"></i> Ketuk di sini untuk mengaktifkan suara notifikasi';
bannerSuara.hidden = true;   // mulai tersembunyi; hanya muncul via bunyikanPing jika pesan baru datang sebelum gesture
function sembunyikanBanner() { bannerSuara.hidden = true; }
function tampilkanBannerJikaPerlu() {
  bannerSuara.hidden = !(suaraAktif && !audioSiap);
}
function aktifkanSuaraDariBanner() {
  bukaKunciAudio();
  sembunyikanBanner();
  if (suaraAktif) bunyikanPing();
}
bannerSuara.addEventListener('click', aktifkanSuaraDariBanner);
bannerSuara.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); aktifkanSuaraDariBanner(); }
});

// Unlock audio pada gesture pertama di mana pun di halaman (sekali saja) —
// sama seperti chat.js. Jadi banner TIDAK perlu muncul proaktif tiap refresh:
// cukup admin mengetuk apa pun (buka percakapan, klik daftar, dll), audio langsung
// aktif & banner sembunyi. Banner hanya muncul sebagai pengingat jika pesan baru
// datang sebelum ada gesture sama sekali (lihat bunyikanPing -> tampilkanBannerJikaPerlu).
(function pasangGestureSekali() {
  const opts = { once: true, capture: true };
  const buka = () => { bukaKunciAudio(); sembunyikanBanner(); };
  document.addEventListener('pointerdown', buka, opts);
  document.addEventListener('keydown', buka, opts);
})();

// Tombol mute di topbar (disisipkan via JS; admin.html tidak berubah).
const btnMute = document.createElement('button');
btnMute.className = 'admin-mute';
btnMute.type = 'button';
btnMute.setAttribute('aria-label', 'Notifikasi suara');
function segarkanTombolMute() {
  if (suaraAktif) {
    btnMute.innerHTML = '<i class="fa-solid fa-bell"></i>';
    btnMute.title = 'Suara notifikasi: NYALA (klik untuk matikan)';
    btnMute.classList.remove('mati');
  } else {
    btnMute.innerHTML = '<i class="fa-solid fa-bell-slash"></i>';
    btnMute.title = 'Suara notifikasi: MATI (klik untuk nyalakan)';
    btnMute.classList.add('mati');
  }
}
btnMute.addEventListener('click', () => {
  suaraAktif = !suaraAktif;
  try { localStorage.setItem('admin_suara', suaraAktif ? 'nyala' : 'mati'); } catch (e) {}
  segarkanTombolMute();
  if (suaraAktif) { bukaKunciAudio(); sembunyikanBanner(); bunyikanPing(); }
  else { tampilkanBannerJikaPerlu(); }
});
segarkanTombolMute();

// Sisipkan banner + tombol mute (admin.html tak berubah).
adminApp.insertBefore(bannerSuara, adminApp.firstChild);
if (btnLogout && btnLogout.parentElement) {
  btnLogout.parentElement.insertBefore(btnMute, btnLogout);
}

// ====== Login email/password ======
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginErr.hidden = true;
  bukaKunciAudio();   // gesture login -> unlock audio sekaligus
  sembunyikanBanner();
  const email = emailInput.value.trim();
  const pass  = passInput.value;
  if (!email || !pass) { loginErr.hidden = false; return; }
  const btn = loginForm.querySelector('.login-btn');
  const teksAsli = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Memproses...";
  try {
    await signInWithEmailAndPassword(auth, email, pass);
    // onAuthStateChanged akan menampilkan dashboard.
  } catch (err) {
    tampilkanErrorLogin(err);
  } finally {
    btn.disabled = false;
    btn.textContent = teksAsli;
  }
});

// ====== Login dengan Google (Gmail asli) ======
const googleProvider = new GoogleAuthProvider();
// Selalu tampilkan daftar pilihan akun Google (jangan langsung pakai akun aktif).
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Hasil login Google via redirect dibaca saat halaman dimuat ulang setelah
// memilih akun di halaman Google.
getRedirectResult(auth).catch((err) => {
  if (err && err.code && err.code !== 'auth/no-auth-event') tampilkanErrorLogin(err, 'google');
});

// Tombol Google ada di admin.html versi baru. Guard null supaya admin.js tetap
// jalan (login email/password) walau admin.html belum ter-update.
if (btnGoogle) {
  btnGoogle.addEventListener('click', async () => {
    loginErr.hidden = true;
    bukaKunciAudio();      // gesture -> unlock audio sekaligus
    sembunyikanBanner();
    if (!emailGoogleSudahDiisi()) {
      loginErr.textContent = "Login Google belum dikonfigurasi: buka admin.js, cari EMAIL_ADMIN_GOOGLE, lalu isi dengan Gmail asli Anda.";
      loginErr.hidden = false;
      return;
    }
    btnGoogle.disabled = true;
    try {
      await signInWithPopup(auth, googleProvider);
      // Sukses -> onAuthStateChanged (cek email admin di sana) menampilkan dashboard.
    } catch (err) {
      if (err && (err.code === 'auth/popup-blocked' ||
                  err.code === 'auth/operation-not-supported-in-this-environment')) {
        // Popup diblokir browser (mis. WebView / browser dalam aplikasi) ->
        // ulangi lewat pindah halaman penuh (redirect).
        try { await signInWithRedirect(auth, googleProvider); return; }
        catch (err2) { tampilkanErrorLogin(err2, 'google'); }
      } else {
        tampilkanErrorLogin(err, 'google');
      }
    } finally {
      btnGoogle.disabled = false;
    }
  });
}

function tampilkanErrorLogin(err, metode) {
  let pesan = "Email atau password salah.";
  if (!err) {
    pesan = "Login gagal (tidak ada detail error). Buka konsol (F12).";
  } else if (err.code === 'auth/unauthorized-domain' || /unauthorized-domain/i.test(err.message || "")) {
    pesan = "Domain ini (" + location.hostname + ") belum diizinkan Firebase. Buka Firebase Console → Authentication → Settings → Authorized domains → Add domain → " + location.hostname + ".";
  } else if (err.code === 'auth/operation-not-allowed') {
    pesan = (metode === 'google')
      ? "Sign-in dengan Google belum diaktifkan. Buka Firebase Console → Authentication → Sign-in method → Google → Enable → pilih support email → Save."
      : "Metode Email/Password belum diaktifkan. Buka Firebase Console → Authentication → Sign-in method → Email/Password → Enable.";
  } else if (err.code === 'auth/popup-closed-by-user') {
    pesan = "Jendela Google ditutup sebelum selesai. Tekan tombol Masuk dengan Google sekali lagi.";
  } else if (err.code === 'auth/popup-blocked') {
    pesan = "Popup Google diblokir browser. Izinkan popup untuk situs ini, lalu coba lagi (atau halaman akan otomatis berpindah ke Google).";
  } else if (err.code === 'auth/cancelled-popup-request') {
    pesan = "Masih ada permintaan login Google yang berjalan. Tutup jendelanya, lalu coba lagi.";
  } else if (err.code === 'auth/admin-restricted-operation') {
    pesan = "Login diblokir Firebase: metode sign-in belum diaktifkan, atau opsi 'Enable create (sign-up)' dimatikan. Buka Firebase Console → Authentication → Sign-in method → pastikan Email/Password & Anonymous aktif; lalu tab Settings → pastikan 'Enable create (sign-up)' ON.";
  } else if (err.code === 'auth/invalid-email') {
    pesan = "Format email tidak valid.";
  } else if (err.code === 'auth/user-not-found') {
    pesan = "Akun admin belum terdaftar (cek tab Users di Firebase Console).";
  } else if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
    pesan = "Password salah. Coba lagi, atau reset password di Firebase Console → Users.";
  } else if (err.code === 'auth/too-many-requests') {
    pesan = "Terlalu banyak percobaan gagal. Coba lagi beberapa menit lagi.";
  } else if (err.code === 'auth/network-request-failed') {
    pesan = "Gangguan koneksi internet. Periksa jaringan lalu coba lagi.";
  } else {
    pesan = "Login gagal. Kode error: " + (err.code || "tidak diketahui") + ". Buka konsol browser (F12) untuk detail.";
  }
  loginErr.textContent = pesan;
  loginErr.hidden = false;
  passInput.value = "";
  passInput.focus();
}

btnLogout.addEventListener('click', async () => {
  activeChatId = null;
  await signOut(auth);
});

// ====== Status auth: tampilkan dashboard atau login ======
onAuthStateChanged(auth, async (user) => {
  // Hanya user non-anonim (admin) yang boleh ke dashboard. Sesi anonim
  // pengunjung yang kebetulan tersimpan di browser sama (default app dipakai
  // bersama chat.js/testimoni.js) dikeluarkan lalu tampilkan form login —
  // supaya dashboard tidak muncul sendiri + "Akses ditolak".
  if (user && !user.isAnonymous) {
    // Khusus login Google: siapa pun bisa menekan tombol Google, jadi pastikan
    // email yang masuk = EMAIL_ADMIN_GOOGLE. Akun lain langsung dikeluarkan.
    const viaGoogle = (user.providerData || []).some(
      (p) => p.providerId === GoogleAuthProvider.PROVIDER_ID
    );
    if (viaGoogle &&
        !(user.email &&
          user.email.toLowerCase() === EMAIL_ADMIN_GOOGLE.trim().toLowerCase())) {
      loginErr.textContent = "Akun Google " + (user.email || "tersebut") +
        " bukan akun admin. Gunakan Gmail admin yang terdaftar.";
      loginErr.hidden = false;
      try { await signOut(auth); } catch (e) {}   // -> onAuthStateChanged(null): form login muncul lagi
      return;
    }
    loginOverlay.hidden = true;
    adminApp.hidden = false;
    // (Jangan tampilkan banner suara di sini — akan muncul tiap refresh saat
    // auto-login. Banner cukup muncul via bunyikanPing bila pesan baru datang
    // sebelum gesture pertama. Unlock audio ditangani gesture listener global.)
    // Pasang ulang listener setiap kali user masuk (token baru). Reset state
    // deteksi pesan baru supaya tidak bunyi ping untuk pesan lama.
    listenerRetry = 0;
    snapshotAwal = true;
    lastUserMsgTime = {};
    // Pastikan token auth siap sebelum pasang listener, supaya tidak kena
    // permission-denied sesaat setelah login (race token vs rules).
    try { await user.getIdToken(); } catch (e) {}
    pasangListenerChats();
  } else {
    // Bukan admin (anonim/tidak ada) -> hentikan listener supaya daftar bersih
    // (tidak ada "Akses ditolak" basi yang menempel saat login berikutnya).
    if (hentikanListenerChats) { try { hentikanListenerChats(); } catch (e) {} hentikanListenerChats = null; }
    // Sesi anonim pengunjung yang nyangkut dikeluarkan. TIDAK memengaruhi chat
    // pengunjung karena chatId pakai localStorage (bukan auth), dan testimoni.js
    // akan masuk anonim lagi saat pengunjung mengirim testimoni.
    if (user && user.isAnonymous) { try { await signOut(auth); } catch (e) {} }
    adminApp.hidden = true;
    loginOverlay.hidden = false;
    emailInput.value = "";
    passInput.value = "";
    emailInput.focus();
  }
});

// ====== Format waktu ======
function formatWaktu(ms) {
  if (!ms) return "";
  if ((Date.now() - ms) / 1000 < 60) return "Barusan";
  return new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}
function formatWaktuList(ms) {
  if (!ms) return "";
  const diff = Date.now() - ms;
  const mnt = Math.floor(diff / 60000);
  if (mnt < 1) return "Baru";
  if (mnt < 60) return mnt + " mnt";
  const jam = Math.floor(mnt / 60);
  if (jam < 24) return jam + " jam";
  const hr = Math.floor(jam / 24);
  if (hr < 7) return hr + " hr";
  return new Date(ms).toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
}

// ====== Auto-prune: hapus chat tanpa pesan yang idle >24 jam ======
let pruneTerakhir = 0;
const PRUNE_INTERVAL = 10 * 60 * 1000;    // minimal 10 menit antar pengecekan
const PRUNE_IDLE     = 24 * 60 * 60 * 1000; // idle > 24 jam

function bersihkanChatKosong() {
  const sekarang = Date.now();
  if (sekarang - pruneTerakhir < PRUNE_INTERVAL) return;
  pruneTerakhir = sekarang;
  for (const id in snapshotChats) {
    const data = snapshotChats[id];
    const msgs = (data && data.messages) || {};
    if (Object.keys(msgs).length > 0) continue;        // ada pesan -> simpan
    const info = (data && data.info) || {};
    const adaNama = !!(info.nama && String(info.nama).trim());
    // Phantom murni: tanpa pesan DAN tanpa nama (mis. pengunjung buka chat
    // tapi tidak jadi ngobrol / tidak kirim nama) -> hapus langsung.
    if (!adaNama) {
      set(ref(db, 'chats/' + id), null).catch((e) =>
        console.warn("Prune phantom " + id + ":", e.code));
      continue;
    }
    // Bernama tapi tanpa pesan -> hapus jika idle >24 jam.
    const dibuat = info.created || info.lastTime || 0;
    if (dibuat && sekarang - dibuat > PRUNE_IDLE) {
      set(ref(db, 'chats/' + id), null).catch((e) =>
        console.warn("Prune idle " + id + ":", e.code));
    }
  }
}

// ====== Listener utama: node "chats/" (hanya admin, via rules) ======
let lastUserMsgTime = {};   // chatId -> waktu pesan user terakhir yang tercatat
let snapshotAwal = true;    // true hanya untuk snapshot pertama (jangan bunyikan)
let hentikanListenerChats = null;
let listenerRetry = 0;      // jumlah coba-ulang listener setelah permission-denied

function pasangListenerChats() {
  if (hentikanListenerChats) { try { hentikanListenerChats(); } catch (e) {} hentikanListenerChats = null; }
  hentikanListenerChats = onValue(
    ref(db, 'chats/'),
    (snap) => {
      listenerRetry = 0;                 // berhasil -> reset hitung coba-ulang
      snapshotChats = snap.val() || {};

      // Deteksi pesan BARU dari pengunjung -> bunyikan ping (kecuali sedang dibuka).
      let adaBaru = false;
      for (const id in snapshotChats) {
        const msgs = (snapshotChats[id] && snapshotChats[id].messages) || {};
        let maxUser = 0;
        for (const k in msgs) {
          const m = msgs[k];
          if (m && m.pengirim === 'user' && typeof m.waktu === 'number' && m.waktu > maxUser) {
            maxUser = m.waktu;
          }
        }
        const sebelumnya = lastUserMsgTime[id] || 0;
        if (maxUser > sebelumnya) {
          lastUserMsgTime[id] = maxUser;
          if (!snapshotAwal && id !== activeChatId) adaBaru = true;
        }
      }
      snapshotAwal = false;
      if (adaBaru) bunyikanPing();

      renderDaftar();
      renderAktif();
      bersihkanChatKosong();
    },
    (err) => {
      console.warn("Listener chats/ gagal:", err.code, err.message);
      if (err.code === 'permission-denied') {
        // Tampilkan UID admin ASLI supaya user bisa langsung salin & tempel ke
        // rules — tidak perlu nyari UID di Firebase Console. Pesan ini muncul
        // juga sebentar saat race token; kalau retry berhasil, snapshot akan
        // otomatis menggantikan pesan ini.
        const uidAdmin = (auth.currentUser && auth.currentUser.uid)
          ? auth.currentUser.uid : '(belum terdeteksi)';
        daftarSesi.innerHTML =
          '<div class="empty-state" style="text-align:left;max-width:520px;margin:24px auto;line-height:1.6">' +
          '<p style="font-size:16px;margin:0 0 8px"><strong>Akses ditolak.</strong> UID admin Anda:</p>' +
          '<p style="margin:0 0 16px"><code style="background:#eef1f5;padding:8px 12px;border-radius:8px;' +
          'font-family:monospace;font-size:14px;word-break:break-all;display:inline-block;max-width:100%">' +
          uidAdmin + '</code></p>' +
          '<p style="margin:0 0 8px"><strong>Cara memperbaiki (sekali saja):</strong></p>' +
          '<ol style="margin:0 0 0 18px;padding:0">' +
          '<li>Salin UID di atas.</li>' +
          '<li>Buka <strong>Firebase Console &rarr; Realtime Database &rarr; Rules</strong>.</li>' +
          '<li>Ganti tulisan <code>MASUKKAN_UID_ADMIN_DI_SINI</code> dengan UID Anda, di BARIS ' +
          '<code>.read</code> <em>dan</em> <code>.write</code> pada node <code>chats</code>.</li>' +
          '<li>Klik <strong>Publish</strong>.</li>' +
          '<li>Refresh halaman ini &rarr; daftar percakapan langsung muncul.</li>' +
          '</ol>' +
          '</div>';
        // Race token? Coba ulang di latar belakang (maks 3x). Kalau berhasil,
        // snapshot akan menggantikan pesan di atas secara otomatis.
        if (listenerRetry < 3) {
          listenerRetry++;
          setTimeout(async () => {
            try { if (auth.currentUser) await auth.currentUser.getIdToken(true); } catch (e) {}
            pasangListenerChats();
          }, 1200 * listenerRetry);
        }
        return;
      }
      // Error lain (mis. jaringan) -> pesan singkat + ajakan refresh.
      daftarSesi.innerHTML =
        '<p class="empty-state">Gagal memuat percakapan (' + (err.code || 'error') +
        '). Periksa koneksi internet lalu refresh halaman.</p>';
    }
  );
}

// ====== Render daftar sesi (panel kiri) ======
function semuaSesi() {
  const arr = [];
  for (const [id, data] of Object.entries(snapshotChats)) {
    const info = (data && data.info) || {};
    let lastTime = info.lastTime || 0;
    if (!lastTime && data && data.messages) {
      const msgs = Object.values(data.messages);
      lastTime = msgs.reduce((m, x) => Math.max(m, x.waktu || 0), 0);
    }
    arr.push({ id, info, lastTime, data });
  }
  arr.sort((a, b) => (b.lastTime || 0) - (a.lastTime || 0));
  return arr;
}

function namaSesi(id) {
  const data = snapshotChats[id];
  const nama = data && data.info && data.info.nama;
  if (nama && typeof nama === 'string' && nama.trim()) return nama.trim();
  const pendek = id.replace(/^chat_/, '').slice(-6);
  return 'Pengunjung ' + pendek;
}

function monogram(nama) {
  if (!nama) return '';
  const t = String(nama).trim();
  if (!t) return '';
  return t.charAt(0).toUpperCase();
}

function renderDaftar() {
  const sesi = semuaSesi();
  const f = filterText.trim().toLowerCase();
  const filtered = f
    ? sesi.filter(s =>
        (s.info.lastMessage || "").toLowerCase().includes(f) ||
        s.id.toLowerCase().includes(f) ||
        (s.info.nama || "").toLowerCase().includes(f))
    : sesi;

  totalSesi.textContent = sesi.length;

  if (filtered.length === 0) {
    daftarSesi.innerHTML = `<p class="empty-state">${sesi.length === 0 ? 'Belum ada percakapan masuk.' : 'Tidak cocok dengan pencarian.'}</p>`;
    return;
  }

  daftarSesi.innerHTML = "";
  filtered.forEach(s => {
    const item = document.createElement('div');
    item.className = 'sesi-item' + (s.id === activeChatId ? ' aktif' : '');
    item.dataset.id = s.id;

    const unread = s.info.unreadAdmin || 0;
    const last = s.info.lastMessage || '(belum ada pesan)';
    const fromAdmin = s.info.lastSender === 'admin';
    const namaTampil = (s.info && s.info.nama && String(s.info.nama).trim()) || '';

    item.innerHTML = `
      <div class="sesi-avatar"></div>
      <div class="sesi-meta">
        <div class="sesi-top">
          <span class="sesi-nama"></span>
          <span class="sesi-time">${formatWaktuList(s.lastTime)}</span>
        </div>
        <div class="sesi-last${fromAdmin ? ' from-admin' : ''}"></div>
      </div>
      ${unread > 0 ? `<span class="sesi-unread">${unread > 9 ? '9+' : unread}</span>` : ''}
    `;
    const avatarEl = item.querySelector('.sesi-avatar');
    if (namaTampil) {
      avatarEl.textContent = monogram(namaTampil);   // textContent = aman dari injeksi HTML
    } else {
      avatarEl.innerHTML = '<i class="fa-solid fa-user"></i>';
    }
    item.querySelector('.sesi-nama').textContent = namaSesi(s.id);
    item.querySelector('.sesi-last').textContent = (fromAdmin ? 'Anda: ' : '') + last;

    item.addEventListener('click', () => pilihSesi(s.id));
    daftarSesi.appendChild(item);
  });
}

searchInput.addEventListener('input', () => { filterText = searchInput.value; renderDaftar(); });

// ====== Pilih sesi ======
function pilihSesi(id) {
  activeChatId = id;
  renderDaftar();
  renderAktif();
  set(ref(db, `chats/${id}/info/unreadAdmin`), 0).catch(() => {});
  adminApp.classList.add('mobile-in-chat');
  inputBalas.focus();
}

chatBack.addEventListener('click', () => {
  activeChatId = null;
  adminApp.classList.remove('mobile-in-chat');
  renderDaftar();
  renderAktif();
});

// ====== Render percakapan aktif (panel kanan) ======
function renderAktif() {
  if (!activeChatId || !snapshotChats[activeChatId]) {
    placeholder.hidden = false;
    chatAktif.hidden = true;
    return;
  }
  const data = snapshotChats[activeChatId];
  const info = data.info || {};
  const messages = data.messages || {};

  placeholder.hidden = true;
  chatAktif.hidden = false;

  chatNama.textContent = namaSesi(activeChatId);
  chatIdEl.textContent = activeChatId;

  const list = Object.entries(messages)
    .map(([k, v]) => v)
    .filter(v => v && v.teks)
    .sort((a, b) => (a.waktu || 0) - (b.waktu || 0));

  chatMsgs.innerHTML = "";
  list.forEach(d => {
    const b = document.createElement('div');
    b.className = `msg-bubble ${d.pengirim === 'admin' ? 'admin-msg' : 'user-msg'}`;
    const p = document.createElement('p'); p.textContent = d.teks;
    const t = document.createElement('span'); t.className = 'msg-time'; t.textContent = formatWaktu(d.waktu);
    b.appendChild(p); b.appendChild(t);
    chatMsgs.appendChild(b);
  });
  chatMsgs.scrollTop = chatMsgs.scrollHeight;
}

// ====== Balas pesan ======
async function balasPesan() {
  const teks = inputBalas.value.trim();
  if (!teks || !activeChatId) return;
  inputBalas.value = "";
  try {
    await push(ref(db, `chats/${activeChatId}/messages`), {
      teks, pengirim: "admin", waktu: Date.now()
    });
    await runTransaction(ref(db, `chats/${activeChatId}/info`), (info) => {
      info = info || {};
      info.created = info.created || Date.now();
      info.lastMessage   = teks;
      info.lastTime      = Date.now();
      info.lastSender    = "admin";
      info.unreadAdmin   = 0;
      info.unreadVisitor = (info.unreadVisitor || 0) + 1;
      return info;
    });
  } catch (err) {
    alert("Gagal mengirim balasan. Periksa koneksi internet Anda.");
    inputBalas.value = teks;
  }
}
btnBalas.addEventListener('click', balasPesan);
inputBalas.addEventListener('keypress', (e) => { if (e.key === 'Enter') balasPesan(); });
