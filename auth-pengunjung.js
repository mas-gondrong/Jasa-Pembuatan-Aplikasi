// auth-pengunjung.js — LOGIN GOOGLE untuk PENGUNJUNG (chat & kirim testimoni).
// Modul bersama: dipakai oleh chat.js DAN testimoni.js (dieksekusi sekali saja).
//
// Aturan aplikasi:
//  - Pengunjung BEBAS melihat beranda dan MEMBACA testimoni (tanpa login).
//  - CHAT dan KIRIM TESTIMONI wajib login dengan Gmail (Google Sign-In).
//    Klik tombol chat / kirim testimoni saat belum login -> muncul modal
//    pemberitahuan "Login Dulu" + tombol "Masuk dengan Google".
//
// Teknis:
//  - Memakai DEFAULT Firebase app (sama dengan admin.js, tapi halaman berbeda).
//  - Login pengunjung = akun Google ASLI; akun Firebase dibuat otomatis saat
//    login pertama (tab Users di Console akan bertambah — itu wajar).
//  - Jika popup Google diblokir browser (mis. WebView), otomatis beralih ke
//    signInWithRedirect. Setelah kembali dari Google, halaman melanjutkan
//    aksi yang tadi ditunda lewat flag sessionStorage (KUNCI_LANJUT):
//    'chat' dibuka lagi jendela chat, 'testimoni' dibuka lagi overlay + form.
//  - Rules database (versi baru) hanya mengizinkan baca/tulis chat & testimoni
//    untuk user NON-ANONIM -> gerbang ini bukan sekadar tampilan, benar-benar
//    diamankan di server.

import { initializeApp, getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
  getRedirectResult, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

// ====== KONFIGURASI FIREBASE (sama dengan admin.js) ======
const firebaseConfig = {
  apiKey: "AIzaSyA3C3BpjOrEA16sop2uIIo52pVvFtAyEDQ",
  authDomain: "jasa-pembuatan-aplikasi-batam.firebaseapp.com",
  databaseURL: "https://jasa-pembuatan-aplikasi-batam-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "jasa-pembuatan-aplikasi-batam",
  storageBucket: "jasa-pembuatan-aplikasi-batam.firebasestorage.app",
  messagingSenderId: "30894586214",
  appId: "1:30894586214:web:def6ccb3da69ebc26e30a7"
};

// Reuse default app bila sudah ada; jika belum, init (aman dipanggil duluan).
let app;
try { app = getApp(); } catch (e) { app = initializeApp(firebaseConfig); }
const db   = getDatabase(app);
const auth = getAuth(app);

const providerGoogle = new GoogleAuthProvider();
// Selalu tampilkan daftar pilihan akun Google (jangan langsung pakai akun aktif).
providerGoogle.setCustomParameters({ prompt: 'select_account' });

// ====== Status user pengunjung ======
let userSekarang = null;
onAuthStateChanged(auth, (u) => { userSekarang = u; });

export const authPengunjung = auth;
export { db, auth };
export { providerGoogle };

/** User yang sedang login (null bila belum). Bisa anonim -> cek sudahLoginGmail(). */
export function userPengunjung() { return userSekarang; }

/** true bila pengunjung sudah login dengan akun NON-ANONIM (Gmail/admin). */
export function sudahLoginGmail() {
  return !!(userSekarang && !userSekarang.isAnonymous);
}

// ====== Flag "lanjut setelah login redirect" (dibagi dengan chat.js/testimoni.js) ======
export const KUNCI_LANJUT = 'gate_lanjut';

// ====== Modal "Login Dulu" (dibuat lewat JS; gaya di style.css .gate-*) ======
const LOGO_G_SVG =
  '<svg class="g-logo" viewBox="0 0 48 48" aria-hidden="true">' +
  '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>' +
  '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>' +
  '<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>' +
  '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>' +
  '</svg>';

const PESAN_DEFAULT =
  'Login dengan Gmail dulu untuk melanjutkan. Masuk sekali saja — sesi Anda tersimpan di HP ini.';

let modalEl = null, pesanEl = null, errEl = null, btnGoogleEl = null, btnTutupEl = null;
let resolveSekarang = null;   // resolve Promise dari mintaLoginGoogle yang aktif
let konteksSekarang = '';     // 'chat' | 'testimoni' — untuk flag lanjut redirect

function pastikanModal() {
  if (modalEl) return modalEl;
  modalEl = document.createElement('div');
  modalEl.className = 'gate-overlay';
  modalEl.id = 'gate-login';
  modalEl.setAttribute('aria-hidden', 'true');
  modalEl.innerHTML =
    '<div class="gate-card" role="dialog" aria-modal="true" aria-label="Login dengan Gmail">' +
    '  <div class="gate-icon"><i class="fa-brands fa-google"></i></div>' +
    '  <h3>Login Dulu, Yuk!</h3>' +
    '  <p class="gate-pesan" id="gate-pesan"></p>' +
    '  <button type="button" class="gate-btn-google" id="gate-btn-google">' + LOGO_G_SVG + ' Masuk dengan Google</button>' +
    '  <button type="button" class="gate-tutup" id="gate-tutup">Nanti Saja</button>' +
    '  <p class="gate-err" id="gate-err" hidden></p>' +
    '  <p class="gate-note"><i class="fa-solid fa-shield-halved"></i> Aman — kami hanya menerima nama &amp; email akun Google Anda untuk verifikasi.</p>' +
    '</div>';
  document.body.appendChild(modalEl);

  pesanEl     = modalEl.querySelector('#gate-pesan');
  errEl       = modalEl.querySelector('#gate-err');
  btnGoogleEl = modalEl.querySelector('#gate-btn-google');
  btnTutupEl  = modalEl.querySelector('#gate-tutup');

  // Tutup modal: tombol "Nanti Saja", ketuk area gelap, atau tombol Escape.
  btnTutupEl.addEventListener('click', () => tutupModal(null));
  modalEl.addEventListener('click', (e) => { if (e.target === modalEl) tutupModal(null); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalEl.classList.contains('aktif')) tutupModal(null);
  });

  // Tombol utama: mulai login Google (popup, fallback redirect).
  btnGoogleEl.addEventListener('click', async () => {
    if (!resolveSekarang) return;
    errEl.hidden = true;
    btnGoogleEl.disabled = true;
    try {
      const cred = await signInWithPopup(auth, providerGoogle);
      tutupModal(cred.user);
    } catch (err) {
      if (err && (err.code === 'auth/popup-blocked' ||
                  err.code === 'auth/operation-not-supported-in-this-environment')) {
        // Popup diblokir browser (mis. WebView / browser dalam aplikasi) ->
        // ulangi lewat pindah halaman penuh. Catat konteks supaya setelah
        // kembali dari Google, halaman melanjutkan aksi yang tadi ditunda.
        try {
          sessionStorage.setItem(KUNCI_LANJUT, konteksSekarang || '');
          await signInWithRedirect(auth, providerGoogle);
          return;   // halaman akan berpindah; Promise dibiarkan menggantung.
        } catch (err2) { tampilErrGate(err2); }
      } else if (err && (err.code === 'auth/popup-closed-by-user' ||
                         err.code === 'auth/cancelled-popup-request')) {
        // Pengunjung menutup jendela Google — modal tetap terbuka, bisa coba lagi.
      } else {
        tampilErrGate(err);
      }
    } finally {
      btnGoogleEl.disabled = false;
    }
  });
  return modalEl;
}

function tutupModal(user) {
  if (modalEl) {
    modalEl.classList.remove('aktif');
    modalEl.setAttribute('aria-hidden', 'true');
  }
  if (resolveSekarang) {
    const r = resolveSekarang;
    resolveSekarang = null;
    r(user);
  }
}

function tampilErrGate(err) {
  let pesan = 'Login gagal. Coba lagi sebentar lagi.';
  if (!err) {
    pesan = 'Login gagal (tanpa detail error). Periksa koneksi internet Anda.';
  } else if (err.code === 'auth/unauthorized-domain' || /unauthorized-domain/i.test(err.message || '')) {
    pesan = 'Domain ini (' + location.hostname + ') belum diizinkan Firebase. Hubungi pemilik situs.';
  } else if (err.code === 'auth/operation-not-allowed') {
    pesan = 'Sign-in Google belum diaktifkan di Firebase Console (Authentication → Sign-in method → Google → Enable).';
  } else if (err.code === 'auth/network-request-failed') {
    pesan = 'Gangguan koneksi internet. Periksa jaringan lalu coba lagi.';
  } else if (err.code === 'auth/too-many-requests') {
    pesan = 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.';
  } else {
    pesan = 'Login gagal. Kode error: ' + (err.code || 'tidak diketahui');
  }
  errEl.textContent = pesan;
  errEl.hidden = false;
}

/**
 * Tampilkan modal "Login Dulu" dan tunggu hasilnya.
 * @param {string} pesan   Kalimat penjelasan kenapa harus login.
 * @param {string} konteks 'chat' | 'testimoni' — dipakai melanjutkan aksi
 *                         otomatis bila login lewat redirect.
 * @returns {Promise<object|null>} user Firebase bila berhasil, null bila ditutup/dibatalkan.
 */
export function mintaLoginGoogle(pesan, konteks) {
  // Ganti permintaan lama bila masih ada (jangan ada dua modal bersamaan).
  if (resolveSekarang) { const r = resolveSekarang; resolveSekarang = null; r(null); }

  const modal = pastikanModal();
  pesanEl.textContent = pesan || PESAN_DEFAULT;
  errEl.hidden = true;
  btnGoogleEl.disabled = false;
  konteksSekarang = konteks || '';

  modal.classList.add('aktif');
  modal.setAttribute('aria-hidden', 'false');

  return new Promise((resolve) => {
    resolveSekarang = resolve;
    // Hapus flag basi dari percobaan redirect yang gagal waktu lalu.
    try { sessionStorage.removeItem(KUNCI_LANJUT); } catch (e) {}
  });
}

// ====== Hasil login via redirect (halaman dimuat ulang setelah pilih akun) ======
// Sukses -> onAuthStateChanged akan memicu "lanjut otomatis" di chat.js /
// testimoni.js lewat flag KUNCI_LANJUT. Gagal -> cukup catat di konsol; pengunjung
// tinggal menekan tombol Google lagi.
getRedirectResult(auth).catch((err) => {
  if (err && err.code && err.code !== 'auth/no-auth-event') {
    console.warn('Login Google (redirect) gagal:', err.code, err.message);
  }
});
