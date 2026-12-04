/* Integração com Firebase Auth (Google) + Cloud Firestore.
   Carrega os módulos ESM sob demanda apenas quando js/firebase-config.js está preenchido.
   Expõe window.N5Cloud. */
(function () {
  "use strict";

  const FB_VER = "11.6.0";
  const FB_BASE = `https://www.gstatic.com/firebasejs/${FB_VER}`;

  const KEYS = {
    history: "n5sim.history.v1",
    practice: "n5sim.practice.v1",
    seen: "n5sim.seen.v1",
    vocab: "n5sim.vocab.v1",
    settings: "n5sim.settings.v1",
    current: "n5sim.current.v1",
    meta: "n5sim.meta.v1"
  };

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const getLS = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const setLS = (k, v) => { try { if (v === null || v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

  function isConfigured() {
    const c = window.FIREBASE_CONFIG;
    if (!c || typeof c !== "object") return false;
    const req = ["apiKey", "authDomain", "projectId"];
    return req.every((k) => typeof c[k] === "string" && c[k].trim().length > 0 && !/^(YOUR_|SEU_|PLACEHOLDER)/i.test(c[k].trim()));
  }

  let sdk = null;
  let app = null;
  let auth = null;
  let db = null;
  let initPromise = null;

  let state = isConfigured() ? "loading" : "unconfigured"; // unconfigured | loading | signed_out | signed_in | offline
  let syncStatus = "idle"; // idle | syncing | ok | error
  let lastSyncAt = null;
  let currentUser = null;
  let suppressSync = false;
  let syncTimer = null;
  const listeners = new Set();

  function emit(reason) {
    listeners.forEach((fn) => { try { fn(getState(), reason); } catch (e) {} });
  }

  function getState() {
    return {
      configured: isConfigured(),
      state,
      syncStatus,
      lastSyncAt,
      user: currentUser ? {
        uid: currentUser.uid,
        displayName: currentUser.displayName || "Estudante",
        email: currentUser.email || "",
        photoURL: currentUser.photoURL || ""
      } : null
    };
  }

  function getMeta() {
    const m = getLS(KEYS.meta, {});
    return {
      currentClearedAt: Number(m.currentClearedAt) || 0,
      settingsUpdatedAt: Number(m.settingsUpdatedAt) || 0,
      deletedHistory: Array.isArray(m.deletedHistory) ? m.deletedHistory : [],
      deletedPractice: Array.isArray(m.deletedPractice) ? m.deletedPractice : []
    };
  }

  function setMeta(next) {
    setLS(KEYS.meta, next);
  }

  function curTimestamp(cur) {
    if (!cur) return 0;
    if (cur.updatedAt) return Number(cur.updatedAt) || 0;
    const t = Date.parse(cur.pausedAt || cur.startedAt || "");
    return Number.isFinite(t) ? t : 0;
  }

  function readLocalBundle() {
    return {
      history: getLS(KEYS.history, []),
      practice: getLS(KEYS.practice, []),
      seen: getLS(KEYS.seen, {}),
      vocab: getLS(KEYS.vocab, {}),
      settings: getLS(KEYS.settings, {}),
      current: getLS(KEYS.current, null),
      meta: getMeta()
    };
  }

  function mergeArraysById(localArr, remoteArr, tombstones) {
    const tomb = new Set(tombstones || []);
    const map = new Map();
    (Array.isArray(remoteArr) ? remoteArr : []).forEach((item) => {
      if (item && item.id && !tomb.has(item.id)) map.set(item.id, item);
    });
    (Array.isArray(localArr) ? localArr : []).forEach((item) => {
      if (item && item.id && !tomb.has(item.id)) map.set(item.id, item);
    });
    return [...map.values()].sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  }

  function mergeBundles(local, remote) {
    const lm = local.meta || getMeta();
    const rm = (remote && remote.meta) || {};
    const deletedHistory = [...new Set([...(lm.deletedHistory || []), ...(rm.deletedHistory || [])])].slice(-200);
    const deletedPractice = [...new Set([...(lm.deletedPractice || []), ...(rm.deletedPractice || [])])].slice(-200);

    const history = mergeArraysById(local.history, remote && remote.history, deletedHistory);
    const practice = mergeArraysById(local.practice, remote && remote.practice, deletedPractice);

    const seen = {};
    const allSeenKeys = new Set([...Object.keys(local.seen || {}), ...Object.keys((remote && remote.seen) || {})]);
    allSeenKeys.forEach((k) => {
      seen[k] = Math.max(Number((local.seen || {})[k]) || 0, Number(((remote && remote.seen) || {})[k]) || 0);
    });

    const vocab = {};
    const allVocabKeys = new Set([...Object.keys(local.vocab || {}), ...Object.keys((remote && remote.vocab) || {})]);
    allVocabKeys.forEach((k) => {
      const lv = (local.vocab || {})[k];
      const rv = ((remote && remote.vocab) || {})[k];
      if (!lv) vocab[k] = rv;
      else if (!rv) vocab[k] = lv;
      else if ((rv.t || 0) > (lv.t || 0)) vocab[k] = rv;
      else if ((lv.t || 0) > (rv.t || 0)) vocab[k] = lv;
      else vocab[k] = (rv.last || 0) > (lv.last || 0) ? rv : lv;
    });

    const lSetAt = Number(lm.settingsUpdatedAt) || 0;
    const rSetAt = Number(rm.settingsUpdatedAt) || 0;
    const settings = rSetAt > lSetAt && remote && remote.settings ? remote.settings : (local.settings || (remote && remote.settings) || {});
    const settingsUpdatedAt = Math.max(lSetAt, rSetAt);

    const lCurAt = curTimestamp(local.current);
    const rCurAt = curTimestamp(remote && remote.current);
    const lCleared = Number(lm.currentClearedAt) || 0;
    const rCleared = Number(rm.currentClearedAt) || 0;
    const currentClearedAt = Math.max(lCleared, rCleared);

    let current = null;
    if (local.current && remote && remote.current) {
      current = rCurAt > lCurAt ? remote.current : local.current;
    } else if (local.current) {
      current = lCurAt >= rCleared ? local.current : null;
    } else if (remote && remote.current) {
      current = rCurAt >= lCleared ? remote.current : null;
    }

    return {
      history,
      practice,
      seen,
      vocab,
      settings,
      current,
      meta: {
        currentClearedAt,
        settingsUpdatedAt,
        deletedHistory,
        deletedPractice
      }
    };
  }

  function applyLocalBundle(bundle) {
    suppressSync = true;
    try {
      setLS(KEYS.history, bundle.history);
      setLS(KEYS.practice, bundle.practice);
      setLS(KEYS.seen, bundle.seen);
      setLS(KEYS.vocab, bundle.vocab);
      if (bundle.settings && Object.keys(bundle.settings).length) setLS(KEYS.settings, bundle.settings);
      setLS(KEYS.current, bundle.current);
      setLS(KEYS.meta, bundle.meta);
    } finally {
      suppressSync = false;
    }
  }

  async function ensureSDK() {
    if (!isConfigured()) return false;
    if (sdk && auth && db) return true;
    if (initPromise) return initPromise;
    initPromise = (async () => {
      try {
        const [appMod, authMod, fsMod] = await Promise.all([
          import(`${FB_BASE}/firebase-app.js`),
          import(`${FB_BASE}/firebase-auth.js`),
          import(`${FB_BASE}/firebase-firestore.js`)
        ]);
        sdk = { appMod, authMod, fsMod };
        app = appMod.initializeApp(window.FIREBASE_CONFIG);
        auth = authMod.getAuth(app);
        db = fsMod.getFirestore(app);
        try { await authMod.getRedirectResult(auth); } catch (e) {}
        authMod.onAuthStateChanged(auth, async (user) => {
          currentUser = user || null;
          if (user) {
            state = "signed_in";
            emit("auth");
            await syncNow();
          } else {
            state = "signed_out";
            syncStatus = "idle";
            emit("auth");
          }
        });
        return true;
      } catch (e) {
        state = "offline";
        emit("offline");
        return false;
      }
    })();
    return initPromise;
  }

  async function syncNow() {
    if (!currentUser || !db || !sdk) return false;
    syncStatus = "syncing";
    emit("sync");
    try {
      const { doc, getDoc, setDoc, serverTimestamp } = sdk.fsMod;
      const ref = doc(db, "users", currentUser.uid);
      const snap = await getDoc(ref);
      const local = readLocalBundle();
      const remote = snap.exists() ? snap.data() : null;
      const merged = mergeBundles(local, remote);
      applyLocalBundle(merged);
      await setDoc(ref, {
        ...merged,
        updatedAt: serverTimestamp()
      }, { merge: true });
      syncStatus = "ok";
      lastSyncAt = new Date().toISOString();
      emit("sync_done");
      return true;
    } catch (e) {
      syncStatus = "error";
      emit("sync_error");
      return false;
    }
  }

  function scheduleSync() {
    if (suppressSync || !currentUser || !isConfigured()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { syncNow(); }, 1500);
  }

  function recordDeletion(kind, id) {
    if (!id) return;
    const m = getMeta();
    const key = kind === "practice" ? "deletedPractice" : "deletedHistory";
    if (!m[key].includes(id)) m[key] = [...m[key], id].slice(-200);
    setMeta(m);
    scheduleSync();
  }

  function recordCurrentCleared() {
    const m = getMeta();
    m.currentClearedAt = Date.now();
    setMeta(m);
    scheduleSync();
  }

  function recordSettingsUpdated() {
    const m = getMeta();
    m.settingsUpdatedAt = Date.now();
    setMeta(m);
    scheduleSync();
  }

  async function signInGoogle() {
    if (!isConfigured()) {
      openAccountModal();
      return false;
    }
    const ok = await ensureSDK();
    if (!ok || !auth || !sdk) {
      window.N5App && window.N5App.toast("Sem conexão com o Firebase no momento.");
      return false;
    }
    const { GoogleAuthProvider, signInWithPopup, signInWithRedirect } = sdk.authMod;
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      await signInWithPopup(auth, provider);
      return true;
    } catch (e) {
      const code = e && e.code;
      if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
        await signInWithRedirect(auth, provider);
        return true;
      }
      if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
        window.N5App && window.N5App.toast("Não foi possível entrar com o Google.");
      }
      return false;
    }
  }

  async function signOutUser() {
    if (!auth || !sdk) return;
    clearTimeout(syncTimer);
    try {
      await sdk.authMod.signOut(auth);
      window.N5App && window.N5App.toast("Você saiu da conta. Seus dados locais continuam salvos.");
    } catch (e) {
      window.N5App && window.N5App.toast("Erro ao sair da conta.");
    }
  }

  /* ---------- Sugestões (Firestore) ---------- */
  async function listSuggestions() {
    if (!isConfigured()) return [];
    const ok = await ensureSDK();
    if (!ok || !db || !sdk) throw new Error("offline");
    const { collection, getDocs, query, orderBy, limit } = sdk.fsMod;
    const q = query(collection(db, "suggestions"), orderBy("createdAt", "desc"), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const x = d.data();
      const ts = x.createdAt && typeof x.createdAt.toMillis === "function" ? x.createdAt.toMillis() : 0;
      return {
        id: d.id,
        title: x.title || "",
        category: x.category || "other",
        description: x.description || "",
        authorUid: x.authorUid || "",
        authorName: x.authorName || "Estudante",
        status: x.status || "nova",
        votesCount: Number(x.votesCount) || 0,
        voterUids: Array.isArray(x.voterUids) ? x.voterUids : [],
        createdAtMs: ts
      };
    });
  }

  async function addSuggestion({ title, category, description }) {
    if (!currentUser) throw new Error("auth_required");
    const ok = await ensureSDK();
    if (!ok || !db || !sdk) throw new Error("offline");
    const { collection, addDoc, serverTimestamp } = sdk.fsMod;
    const authorName = (currentUser.displayName || "Estudante").trim().slice(0, 80);
    const ref = await addDoc(collection(db, "suggestions"), {
      title: String(title).trim(),
      category: String(category || "feature"),
      description: String(description).trim(),
      authorUid: currentUser.uid,
      authorName,
      status: "nova",
      votesCount: 1,
      voterUids: [currentUser.uid],
      createdAt: serverTimestamp()
    });
    return ref.id;
  }

  async function toggleVote(suggestionId, currentlyVoted) {
    if (!currentUser) throw new Error("auth_required");
    const ok = await ensureSDK();
    if (!ok || !db || !sdk) throw new Error("offline");
    const { doc, updateDoc, arrayUnion, arrayRemove, increment } = sdk.fsMod;
    const ref = doc(db, "suggestions", suggestionId);
    await updateDoc(ref, {
      voterUids: currentlyVoted ? arrayRemove(currentUser.uid) : arrayUnion(currentUser.uid),
      votesCount: increment(currentlyVoted ? -1 : 1)
    });
  }

  async function deleteSuggestion(suggestionId) {
    if (!currentUser) throw new Error("auth_required");
    const ok = await ensureSDK();
    if (!ok || !db || !sdk) throw new Error("offline");
    const { doc, deleteDoc } = sdk.fsMod;
    await deleteDoc(doc(db, "suggestions", suggestionId));
  }

  /* ---------- Modal de conta ---------- */
  function closeAccountModal() {
    const old = document.getElementById("n5AuthModal");
    if (old) old.remove();
  }

  function openAccountModal() {
    closeAccountModal();
    const st = getState();
    const ico = (n) => `<svg class="ico" aria-hidden="true"><use href="#i-${n}"/></svg>`;
    const backdrop = document.createElement("div");
    backdrop.id = "n5AuthModal";
    backdrop.className = "modal-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-labelledby", "authModalTitle");

    let bodyHTML = "";
    if (!st.configured) {
      bodyHTML = `
        <p class="muted">A sincronização na nuvem usa o <b>Firebase (Auth Google + Firestore)</b>, que ainda não foi configurado neste projeto.</p>
        <div class="notice-box" style="margin:12px 0">Para ativar, crie um projeto gratuito no Firebase, cole as chaves em <code>js/firebase-config.js</code> e siga o guia em <code>FIREBASE_SETUP.md</code>.</div>
        <p class="small muted">Enquanto isso, todas as suas provas, treinos e vocabulário continuam sendo salvos localmente neste aparelho.</p>
        <div class="row" style="justify-content:flex-end;margin-top:16px">
          <button class="btn primary" id="mClose">Entendi</button>
        </div>`;
    } else if (st.state === "offline") {
      bodyHTML = `
        <p class="muted">Não foi possível conectar ao Firebase agora (modo offline ou bloqueio de rede).</p>
        <p class="small muted">Seu progresso continua salvo neste aparelho e será sincronizado quando houver conexão.</p>
        <div class="row" style="justify-content:flex-end;margin-top:16px">
          <button class="btn primary" id="mClose">Fechar</button>
        </div>`;
    } else if (!st.user) {
      bodyHTML = `
        <p class="muted">Entre com sua conta Google para sincronizar simulados, provas pausadas, treino livre e vocabulário entre celular e computador.</p>
        <p class="small muted">Também libera o envio e votação no mural de <a href="#/suggestions" id="mSugLink">Sugestões</a>.</p>
        <div class="row" style="justify-content:flex-end;margin-top:18px">
          <button class="btn ghost" id="mClose">Agora não</button>
          <button class="btn primary" id="mLogin">${ico("user")}Entrar com Google</button>
        </div>`;
    } else {
      const initial = (st.user.displayName || "E").charAt(0).toUpperCase();
      const syncLabel = st.syncStatus === "syncing"
        ? "Sincronizando…"
        : st.syncStatus === "error"
          ? "Erro ao sincronizar (verifique conexão/regras)"
          : st.lastSyncAt
            ? `Sincronizado às ${new Date(st.lastSyncAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
            : "Pronto para sincronizar";
      bodyHTML = `
        <div class="account-card">
          ${st.user.photoURL ? `<img class="avatar-lg" src="${esc(st.user.photoURL)}" alt="" referrerpolicy="no-referrer">` : `<span class="avatar-lg fallback">${esc(initial)}</span>`}
          <div style="min-width:0">
            <div style="font-weight:700">${esc(st.user.displayName)}</div>
            <div class="small muted" style="overflow-wrap:anywhere">${esc(st.user.email)}</div>
          </div>
        </div>
        <div class="sync-banner">${ico("cloud")}<span>${esc(syncLabel)}</span></div>
        <div class="row" style="margin-top:18px">
          <button class="btn sm" id="mSync">${ico("cloud")}Sincronizar agora</button>
          <span class="spacer"></span>
          <button class="btn sm ghost" id="mLogout">${ico("logout")}Sair</button>
          <button class="btn sm primary" id="mClose">Fechar</button>
        </div>`;
    }

    backdrop.innerHTML = `<div class="sheet modal-sheet">
      <div class="row" style="margin-bottom:12px">
        <h2 id="authModalTitle" style="margin:0">Conta e sincronização</h2>
        <span class="spacer"></span>
        <button class="iconbtn" id="mX" aria-label="Fechar">${ico("x")}</button>
      </div>
      ${bodyHTML}
    </div>`;

    document.body.appendChild(backdrop);
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeAccountModal(); });
    const onKey = (e) => { if (e.key === "Escape") { closeAccountModal(); document.removeEventListener("keydown", onKey); } };
    document.addEventListener("keydown", onKey);
    const closeAndClean = () => { closeAccountModal(); document.removeEventListener("keydown", onKey); };

    backdrop.querySelector("#mX").onclick = closeAndClean;
    const mc = backdrop.querySelector("#mClose"); if (mc) mc.onclick = closeAndClean;
    const ms = backdrop.querySelector("#mSugLink"); if (ms) ms.onclick = closeAndClean;
    const ml = backdrop.querySelector("#mLogin");
    if (ml) ml.onclick = async () => { ml.disabled = true; const ok = await signInGoogle(); if (ok) closeAndClean(); else ml.disabled = false; };
    const msy = backdrop.querySelector("#mSync");
    if (msy) msy.onclick = async () => { msy.disabled = true; await syncNow(); openAccountModal(); };
    const mlo = backdrop.querySelector("#mLogout");
    if (mlo) mlo.onclick = async () => { await signOutUser(); closeAndClean(); };
  }

  function init() {
    if (isConfigured()) ensureSDK();
    else emit("unconfigured");
  }

  window.N5Cloud = {
    init,
    isConfigured,
    getState,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    signInGoogle,
    signOut: signOutUser,
    syncNow,
    scheduleSync,
    recordDeletion,
    recordCurrentCleared,
    recordSettingsUpdated,
    openAccountModal,
    listSuggestions,
    addSuggestion,
    toggleVote,
    deleteSuggestion
  };
})();
