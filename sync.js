/* 家族同期: Firebase Auth（メール+パスワード）+ Firestore。
   localStorage をそのままキャッシュとして使い、対象キーだけをクラウドと同期する。
   競合は「新しい保存が勝つ」方式。同時に両端末で同じアプリを触る想定はしていない。 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

const seg = location.pathname.split("/").filter(Boolean);
const APPKEY = seg[seg.length - 1] || "home";
const KEYS = {
  sansuu: ["mathdrill_state_v1", "family_grade_v1"],
  kanji: ["kanji-training-v1", "family_grade_v1"],
  nazotoki: ["nazotoki_state_v1", "family_grade_v1"],
  typing: ["typing-yamanobori-v1", "family_grade_v1"],
  triptalk: ["tt_profile_v1", "tt_cards_v1", "family_grade_v1"],
  points: ["points_wallet_v1", "family_grade_v1"]
}[APPKEY];
if (!KEYS || !window.FIREBASE_CONFIG || window.FIREBASE_CONFIG.apiKey.startsWith("__")) {
  // 未設定・対象外ページでは何もしない
} else {
  const app = initializeApp(window.FIREBASE_CONFIG);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const deviceId = (() => { try { let d = localStorage.getItem("family_device_id"); if (!d) { d = Math.random().toString(36).slice(2, 9); localStorage.setItem("family_device_id", d); } return d; } catch (e) { return "dev"; } })();

  // ---- 状態表示ピル ----
  const pill = document.createElement("button");
  pill.style.cssText = "position:fixed;left:10px;bottom:10px;z-index:99990;font-size:12px;padding:7px 12px;border-radius:999px;border:1px solid #cbdce6;background:#ffffffee;color:#1b2b3a;box-shadow:0 2px 8px #1b2b3a22";
  pill.textContent = "☁️ 同期: 確認中";
  document.body.appendChild(pill);
  const setPill = t => { pill.textContent = t; };

  // ---- ログインパネル ----
  let panel = null;
  function showPanel(msg) {
    if (panel) { panel.remove(); panel = null; }
    panel = document.createElement("div");
    panel.style.cssText = "position:fixed;inset:0;background:rgba(20,35,50,.55);z-index:99999;display:flex;align-items:center;justify-content:center;padding:20px";
    panel.innerHTML = '<div style="background:#fff;color:#1b2b3a;border-radius:20px;padding:24px;max-width:360px;width:100%;font-family:-apple-system,sans-serif">'
      + '<div style="font-size:19px;font-weight:700;margin-bottom:6px">☁️ 家族同期</div>'
      + '<div style="font-size:13px;color:#5e7384;margin-bottom:12px">iPadとiPhoneで同じ記録にするには、両方で同じメールアドレスとパスワードでログインしてください。最初の端末では「新規登録」、2台目では「ログイン」です。</div>'
      + (msg ? '<div style="color:#c0392b;font-size:13px;margin-bottom:8px">' + msg + '</div>' : '')
      + '<input type="email" placeholder="メールアドレス" autocomplete="username" style="width:100%;box-sizing:border-box;font-size:16px;padding:10px;border:2px solid #cbdce6;border-radius:12px;margin-bottom:8px">'
      + '<input type="password" placeholder="パスワード（6文字以上）" autocomplete="current-password" style="width:100%;box-sizing:border-box;font-size:16px;padding:10px;border:2px solid #cbdce6;border-radius:12px;margin-bottom:12px">'
      + '<div><button class="in" style="font-size:16px;font-weight:700;padding:11px 18px;border:0;border-radius:12px;background:#1677c8;color:#fff;margin-right:8px">ログイン</button>'
      + '<button class="up" style="font-size:16px;padding:11px 14px;border:1px solid #cbdce6;border-radius:12px;background:#fff">新規登録</button></div>'
      + '<div style="margin-top:12px"><button class="later" style="font-size:13px;background:none;border:0;color:#5e7384;text-decoration:underline">あとで（この端末だけで使う）</button></div></div>';
    document.body.appendChild(panel);
    const em = panel.querySelector('input[type=email]'), pw = panel.querySelector('input[type=password]');
    const err = m => showPanel(m);
    panel.querySelector(".in").onclick = async () => { try { await signInWithEmailAndPassword(auth, em.value.trim(), pw.value); } catch (e) { err("ログインできませんでした：" + e.code); } };
    panel.querySelector(".up").onclick = async () => { try { await createUserWithEmailAndPassword(auth, em.value.trim(), pw.value); } catch (e) { err("登録できませんでした：" + e.code); } };
    panel.querySelector(".later").onclick = () => { panel.remove(); panel = null; setPill("☁️ 同期: オフ（この端末のみ）"); };
  }
  pill.onclick = () => { if (auth.currentUser) { if (confirm("同期中です。ログアウトしますか？（記録はこの端末に残ります）")) signOut(auth); } else showPanel(); };

  // ---- 同期本体 ----
  const rawSet = Storage.prototype.setItem, rawRemove = Storage.prototype.removeItem;
  let remoteRev = 0, lastRemoteJson = "", applying = false, pushTimer = null, started = false;
  let pendingRemote = null, pendingTimer = null; const bootedAt = Date.now();

  // キーの並び順に左右されない比較用文字列化（Firestoreはマップの並びを変えて返すため、
  // 通常の JSON.stringify 比較だと「同じ内容」でも不一致になり、開き直しが繰り返される）
  function canon(v) {
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
    return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  }
  function collect() {
    const o = {};
    for (const k of KEYS) { try { const v = localStorage.getItem(k); if (v !== null) o[k] = JSON.parse(v); } catch (e) {} }
    return o;
  }
  async function push(ref) {
    const data = collect();
    const json = canon(data);
    if (json === lastRemoteJson) return;
    remoteRev += 1; lastRemoteJson = json;
    try {
      await setDoc(ref, { keys: data, rev: remoteRev, clientTs: Date.now(), origin: deviceId, updatedAt: serverTimestamp() });
      setPill("☁️ 同期: ずみ " + new Date().toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" }));
    } catch (e) { setPill("☁️ 同期: 失敗（この端末には保存ずみ）"); }
  }
  function applyRemote(data) {
    const json = canon(data || {});
    if (json === canon(collect())) { lastRemoteJson = json; pendingRemote = null; return; }
    // 起動直後（8秒以内）で練習中でない時だけ、その場で反映して開き直す。
    // それ以外は絶対に開き直さない（他の端末の更新は、次に開いた時に取り込む）。
    // 開いている間の開き直しは「進んでも戻る」事故の元なので、ここで断ち切る。
    if (window.__appBusy || Date.now() - bootedAt > 8000) { pendingRemote = data; return; }
    applying = true;
    for (const k of KEYS) {
      if (data && data[k] !== undefined) rawSet.call(localStorage, k, JSON.stringify(data[k]));
      else rawRemove.call(localStorage, k);
    }
    applying = false; lastRemoteJson = json;
    const h = "sync_applied_" + APPKEY;
    try {
      if (localStorage.getItem(h) !== json) { rawSet.call(localStorage, h, json); location.reload(); }
    } catch (e) {}
  }
  function startSync(user) {
    if (started) return; started = true;
    const ref = doc(db, "users", user.uid, "apps", APPKEY);
    // localStorage への書き込みを横取りして自動で上げる
    Storage.prototype.setItem = function (k, v) {
      rawSet.call(this, k, v);
      if (this === localStorage && KEYS.includes(k) && !applying) { clearTimeout(pushTimer); pushTimer = setTimeout(() => push(ref), 1200); }
    };
    Storage.prototype.removeItem = function (k) {
      rawRemove.call(this, k);
      if (this === localStorage && KEYS.includes(k) && !applying) { clearTimeout(pushTimer); pushTimer = setTimeout(() => push(ref), 1200); }
    };
    onSnapshot(ref, snap => {
      if (!snap.exists()) { push(ref); return; }
      const d = snap.data();
      remoteRev = Math.max(remoteRev, d.rev || 0);
      if (d.origin === deviceId && canon(d.keys || {}) === lastRemoteJson) return;
      setPill("☁️ 同期: ずみ " + new Date().toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" }));
      applyRemote(d.keys || {});
    }, () => setPill("☁️ 同期: 接続エラー"));
    getDoc(ref).then(s => { if (!s.exists()) push(ref); });
    if (APPKEY === "points") {
      // ポイントページでは他の科目のクラウド記録も取り込んで合計する
      const others = { sansuu: ["mathdrill_state_v1", "family_grade_v1"], kanji: ["kanji-training-v1", "family_grade_v1"], nazotoki: ["nazotoki_state_v1", "family_grade_v1"], typing: ["typing-yamanobori-v1", "family_grade_v1"] };
      Promise.all(Object.keys(others).map(async a => {
        try {
          const os = await getDoc(doc(db, "users", user.uid, "apps", a));
          if (!os.exists()) return "";
          const ks = (os.data() || {}).keys || {};
          let sig = "";
          for (const k of others[a]) {
            if (ks[k] !== undefined) { const v = JSON.stringify(ks[k]); sig += k + "=" + v + ";"; if (localStorage.getItem(k) !== v) rawSet.call(localStorage, k, v); }
          }
          return a + ":" + sig;
        } catch (e) { return ""; }
      })).then(sigs => {
        const h = "sync_points_pull";
        try {
          const joined = sigs.join("|");
          // 開き直しは起動直後だけ。それ以外は次に開いた時に反映される
          if (localStorage.getItem(h) !== joined) { rawSet.call(localStorage, h, joined); if (Date.now() - bootedAt < 8000) location.reload(); }
        } catch (e) {}
      });
    }
    setPill("☁️ 同期: ログイン中");
  }
  onAuthStateChanged(auth, user => {
    if (user) { if (panel) { panel.remove(); panel = null; } startSync(user); }
    else { setPill("☁️ 同期: ログインが必要"); showPanel(); }
  });
}
