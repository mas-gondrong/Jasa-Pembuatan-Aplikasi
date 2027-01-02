// chat.js — logika widget chat pengunjung.
// Dimuat oleh index.html lewat <script type="module" src="chat.js"></script>.
//
// GERBANG LOGIN: chat hanya untuk pengunjung yang sudah LOGIN DENGAN GMAIL
// (Google Sign-In via auth-pengunjung.js). Melihat beranda & membaca testimoni
// tetap bebas tanpa login. Klik tombol chat saat belum login -> muncul modal
// pemberitahuan "Login Dulu" + tombol Masuk dengan Google.
//
// Identitas percakapan = chatId ACAK (UUID) yang disimpan di localStorage
// (kunci "chat_id"), BUKAN UID auth. Riwayat chat pengunjung lama tetap
// tersambung (chatId tidak berubah setelah update ini).
//
// Rules Firebase versi baru: chats/$chatId hanya bisa dibaca/ditulis user
// NON-ANONIM (login Gmail/admin); daftar semua chat (chats/) hanya admin.
// Listener chat dipasang ULANG setiap login sukses (lihat onAuthStateChanged).
//
// Fitur lain:
//  - Nama pengunjung otomatis diisi dari profil Google (bisa ditimpa manual).
//  - LABEL "Admin": setiap balasan admin diberi nama pengirim "Admin" di atas
//    bubble (span.msg-nama, gaya di style.css) supaya pengunjung jelas melihat
//    mana pesan dari admin dan mana pesan mereka sendiri.
//  - Notifikasi suara "ding-ding" (Web Audio) saat admin membalas & jendela tertutup.
//  - info.created dicatat saat chat dibuat, dipakai admin untuk auto-prune.

import {
  db, auth, sudahLoginGmail, userPengunjung, mintaLoginGoogle, KUNCI_LANJUT
} from "./auth-pengunjung.js";
import {
  ref, push, set, runTransaction, onValue
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import {
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

let chatId = null;

const PESAN_SAMBUTAN =
  "Halo Kak! Selamat datang di Jasa Pembuatan Aplikasi UMKM. Ada yang bisa kami bantu untuk bisnis Anda hari ini?";
const PESAN_HINT_NAMA =
  "Sebelum mulai, tulis nama Anda di kolom bawah ya, Kak — supaya kami bisa menyapa Anda dengan hangat.";

// ====== Elemen UI ======
const fab        = document.getElementById('chat-fab');
const badge      = document.getElementById('chat-badge');
const jendela    = document.getElementById('chat-window');
const btnClose   = document.getElementById('chat-close');
const btnKirim   = document.getElementById('btn-kirim-pesan');
const inputPesan = document.getElementById('input-pesan-user');
const chatBody   = document.getElementById('chat-box-messages');

let jendelaTerbuka = false;

// ====== Nama pengunjung (localStorage) ======
const KEY_NAMA = 'chat_nama_pengunjung';
let namaPengunjung = '';
try {
  namaPengunjung = (localStorage.getItem(KEY_NAMA) || '').trim().slice(0, 30);
} catch (e) { namaPengunjung = ''; }

function updateInputState() {
  inputPesan.placeholder = namaPengunjung ? "Tulis pesan…" : "Tulis nama Anda dulu…";
  inputPesan.setAttribute('autocomplete', 'off');
}
updateInputState();

chatBody.innerHTML = '<div class="msg-bubble admin-msg"><p>Menyiapkan chat...</p></div>';

let lastMessagesSnap = null;

// ====== Notifikasi suara pengunjung (Web Audio API) ======
let audioCtx = null;
let audioSiap = false;   // true setelah gesture pertama pengunjung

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
  if (!audioSiap || !audioCtx) return;
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  const t0 = audioCtx.currentTime;
  const mainkan = (freq, mulai, dur) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t0 + mulai);
    g.gain.linearRampToValueAtTime(0.20, t0 + mulai + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + mulai + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(t0 + mulai); o.stop(t0 + mulai + dur + 0.03);
  };
  mainkan(880.00, 0.00, 0.16);     // A5
  mainkan(1174.66, 0.14, 0.24);    // D6 — "ding-ding" naik
}

// Unlock audio pada gesture pertama di mana pun di halaman (sekali saja).
(function pasangGestureSekali() {
  const opts = { once: true, capture: true };
  document.addEventListener('pointerdown', bukaKunciAudio, opts);
  document.addEventListener('keydown', bukaKunciAudio, opts);
})();

// ====== Buka / tutup jendela (full-screen) ======
function bukaJendela() {
  jendela.classList.add('aktif');
  jendela.setAttribute('aria-hidden', 'false');
  jendelaTerbuka = true;
  bukaKunciAudio();                 // tap FAB = gesture -> unlock audio
  sembunyikanBadge();
  // Reset unreadVisitor HANYA bila node info sudah ada -> jangan buat node
  // phantom (info tanpa nama) hanya karena pengunjung membuka jendela.
  if (chatId) {
    runTransaction(ref(db, `chats/${chatId}/info`), (info) => {
      if (!info) return null;        // belum ada info -> jangan buat node
      info.unreadVisitor = 0;
      return info;
    }).catch(() => {});
  }
  setTimeout(() => inputPesan.focus(), 300);
}
function tutupJendela() {
  jendela.classList.remove('aktif');
  jendela.setAttribute('aria-hidden', 'true');
  jendelaTerbuka = false;
}

// GERBANG LOGIN: klik tombol chat saat belum login Gmail -> pemberitahuan +
// modal login. Setelah login sukses, jendela chat langsung dibuka.
fab.addEventListener('click', async () => {
  if (jendelaTerbuka) { tutupJendela(); return; }
  bukaKunciAudio();
  if (!sudahLoginGmail()) {
    const user = await mintaLoginGoogle(
      "Chat hanya untuk pengunjung yang sudah login dengan Gmail — supaya percakapan Anda aman dan balasan admin tidak hilang.",
      'chat'
    );
    if (!user) return;               // "Nanti Saja" / dibatalkan -> jangan buka chat
  }
  bukaJendela();
});
btnClose.addEventListener('click', tutupJendela);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && jendelaTerbuka) tutupJendela();
});

// ====== Badge belum-dibaca ======
function tampilkanBadge(n) {
  if (n > 0) {
    badge.textContent = n > 9 ? '9+' : String(n);
    badge.hidden = false;
  } else {
    sembunyikanBadge();
  }
}
function sembunyikanBadge() { badge.hidden = true; badge.textContent = '0'; }

// ====== Render pesan ======
function formatWaktu(ms) {
  if (!ms || (Date.now() - ms) / 1000 < 60) return "Barusan";
  return new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}
function buatBubble(teks, pengirim, waktu) {
  const b = document.createElement('div');
  b.className = `msg-bubble ${pengirim === 'user' ? 'user-msg' : 'admin-msg'}`;
  // Label "Admin" — dipasang di SEMUA bubble admin (termasuk pesan sambutan)
  // supaya jelas pesan itu dari admin. Bubble pengunjung (kanan) tanpa label
  // karena jelas milik sendiri. Gaya label: .msg-nama di style.css.
  if (pengirim !== 'user') {
    const label = document.createElement('span');
    label.className = 'msg-nama';
    label.textContent = 'Admin';
    b.appendChild(label);
  }
  const p = document.createElement('p'); p.textContent = teks;
  const s = document.createElement('span'); s.className = 'msg-time'; s.textContent = waktu;
  b.appendChild(p); b.appendChild(s);
  return b;
}
function buatBubbleHint(teks) {
  const b = document.createElement('div');
  b.className = 'msg-bubble admin-msg msg-hint';
  const p = document.createElement('p'); p.textContent = teks;
  b.appendChild(p);
  return b;
}

function renderChatBody() {
  chatBody.innerHTML = "";
  const snap = lastMessagesSnap;
  const adaPesan = snap && snap.exists();
  if (!adaPesan) {
    chatBody.appendChild(buatBubble(PESAN_SAMBUTAN, "admin", "Barusan"));
  } else {
    snap.forEach((child) => {
      const d = child.val();
      if (!d || !d.teks) return;
      chatBody.appendChild(buatBubble(d.teks, d.pengirim, formatWaktu(d.waktu)));
    });
  }
  if (!namaPengunjung) chatBody.appendChild(buatBubbleHint(PESAN_HINT_NAMA));
  chatBody.scrollTop = chatBody.scrollHeight;
}

// ====== Listener pesan + deteksi balasan admin -> bunyikan jika jendela tertutup ======
let lastAdminMsgTime = 0;
let chatPernahDimuat = false;   // false hanya sampai snapshot pertama selesai
let hentikanChat = null;

function pasangChat() {
  if (!chatId) return;
  if (hentikanChat) hentikanChat();
  hentikanChat = onValue(ref(db, `chats/${chatId}/messages`), (snap) => {
    lastMessagesSnap = snap;
    renderChatBody();

    // Cari waktu pesan admin terbaru.
    let maxAdmin = 0;
    snap.forEach((child) => {
      const d = child.val();
      if (d && d.pengirim === 'admin' && typeof d.waktu === 'number' && d.waktu > maxAdmin) {
        maxAdmin = d.waktu;
      }
    });
    if (maxAdmin > lastAdminMsgTime) {
      lastAdminMsgTime = maxAdmin;
      // Bunyikan hanya kalau BUKAN snapshot pertama dan jendela TERTUTUP.
      if (chatPernahDimuat && !jendelaTerbuka) bunyikanPing();
    }
    chatPernahDimuat = true;
  }, (err) => {
    console.warn("Listener messages gagal:", err.code, err.message);
    if (err.code === 'permission-denied') {
      chatBody.innerHTML = '<div class="msg-bubble admin-msg"><p>Chat belum bisa dibuka karena sesi login Gmail belum aktif. ' +
        'Tutup jendela ini (tombol ×), ketuk lagi tombol chat, lalu login dengan Google. ' +
        'Kalau sudah login tapi tetap gagal, rules Firebase versi terbaru mungkin belum ' +
        'di-Publish (lihat database.rules.json).</p></div>';
    }
  });
}

// ====== Listener info (badge belum-dibaca) ======
let hentikanInfo = null;
function pasangInfo() {
  if (!chatId) return;
  if (hentikanInfo) hentikanInfo();
  hentikanInfo = onValue(ref(db, `chats/${chatId}/info`), (snap) => {
    const info = snap.val() || {};
    const unread = info.unreadVisitor || 0;
    if (jendelaTerbuka) sembunyikanBadge();
    else tampilkanBadge(unread);
  }, (err) => { console.warn("Listener info gagal:", err.code, err.message); });
}

// ====== Siapkan chatId (stabil di localStorage) + pasang listener ======
// chatId acak (UUID) disimpan di localStorage -> bertahan walau auth anonim
// dihapus browser. Selama localStorage ada, pengunjung tetap melihat chatnya.
const KEY_CHATID = 'chat_id';
function buatIdAcak() {
  try { if (crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
  let s = '';
  for (let i = 0; i < 4; i++) s += Math.random().toString(36).slice(2, 10);
  return s + '-' + Date.now().toString(36);
}
try {
  chatId = localStorage.getItem(KEY_CHATID);
  if (!chatId) { chatId = buatIdAcak(); localStorage.setItem(KEY_CHATID, chatId); }
} catch (e) {
  chatId = buatIdAcak();
}

// Listener chat & info TIDAK dipasang di sini — hanya dipasang saat pengunjung
// sudah login (onAuthStateChanged di bawah), karena rules baru menolak akses
// tanpa login (permission-denied).

function pasangSemuaListener() {
  if (!chatId) return;
  pasangChat();
  pasangInfo();
}

// ====== Status login: pasang/lepas listener + prefill nama + lanjut otomatis =====
onAuthStateChanged(auth, async (user) => {
  if (user && !user.isAnonymous) {
    // Lanjut otomatis setelah login via redirect (popup Google diblokir browser):
    // pengunjung tadinya menekan tombol chat -> jendela chat dibuka lagi.
    try {
      if (sessionStorage.getItem(KUNCI_LANJUT) === 'chat') {
        sessionStorage.removeItem(KUNCI_LANJUT);
        if (!jendelaTerbuka) bukaJendela();
      }
    } catch (e) {}

    // Nama pengunjung otomatis dari profil Google (sekali saja; bisa ditimpa
    // manual dengan hapus localStorage / kirim nama baru — lihat kirimPesan).
    if (!namaPengunjung && user.displayName) {
      namaPengunjung = String(user.displayName).trim().slice(0, 30);
      try { localStorage.setItem(KEY_NAMA, namaPengunjung); } catch (e) {}
      updateInputState();
      renderChatBody();
    }

    // Pasang ULANG listener: token auth baru, pastikan tidak kena
    // permission-denied sesaat setelah login (race token vs rules).
    try { await user.getIdToken(); } catch (e) {}
    pasangSemuaListener();
  } else {
    // Belum login / sesi berakhir -> lepas listener supaya tidak menabrak rules.
    if (hentikanChat) { try { hentikanChat(); } catch (e) {} hentikanChat = null; }
    if (hentikanInfo) { try { hentikanInfo(); } catch (e) {} hentikanInfo = null; }
  }
});

// ====== Kirim: gerbang nama dulu, lalu pesan ======
async function kirimPesan() {
  const teks = inputPesan.value.trim();
  if (teks === "") return;

  // Tahap 1: belum ada nama -> simpan sebagai nama.
  if (!namaPengunjung) {
    const nama = teks.slice(0, 30);
    namaPengunjung = nama;
    try { localStorage.setItem(KEY_NAMA, nama); } catch (e) {}
    inputPesan.value = "";
    updateInputState();
    if (chatId) {
      runTransaction(ref(db, `chats/${chatId}/info`), (info) => {
        info = info || {};
        info.nama = nama;
        info.created = info.created || Date.now();
        return info;
      }).catch(() => {});
    }
    renderChatBody();
    setTimeout(() => inputPesan.focus(), 30);
    return;
  }

  // Tahap 2: nama sudah ada -> kirim pesan.
  if (!chatId) {
    alert("Chat sedang bersiap, coba beberapa detik lagi.");
    inputPesan.value = "";
    return;
  }
  inputPesan.value = "";
  try {
    await push(ref(db, `chats/${chatId}/messages`), {
      teks, pengirim: "user", waktu: Date.now()
    });
    await runTransaction(ref(db, `chats/${chatId}/info`), (info) => {
      info = info || {};
      info.nama = namaPengunjung;
      info.created = info.created || Date.now();
      info.lastMessage = teks;
      info.lastTime    = Date.now();
      info.lastSender  = "user";
      info.unreadAdmin = (info.unreadAdmin || 0) + 1;
      return info;
    });
  } catch (err) {
    alert("Gagal mengirim. Periksa koneksi internet Anda.");
    inputPesan.value = teks;
  }
}
btnKirim.addEventListener('click', kirimPesan);
inputPesan.addEventListener('keypress', (e) => { if (e.key === 'Enter') kirimPesan(); });

// Pengunjung kembali ke tab -> pasang ulang listener (hanya bila sudah login,
// karena rules baru menolak akses tanpa login).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && chatId && sudahLoginGmail()) {
    pasangChat();
    pasangInfo();
  }
});
