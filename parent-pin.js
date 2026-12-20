/* おうちの人用 PIN（全アプリ共通・この端末のブラウザ内だけ）
   さんすうの保護者PINがこの端末にあればそれを使う。なければ最初に決める。
   子どもがうっかり触るのを止めるためのもので、強いセキュリティではない。 */
(function(){
  const KEY='family_parent_pin_v1', UNLOCK_MS=3*60*1000;
  let unlockedUntil=0;
  function sansuuPin(){
    try{ const s=JSON.parse(localStorage.getItem('mathdrill_state_v1')||'null');
      return (s&&s.settings&&s.settings.pin)?String(s.settings.pin):null; }catch(e){ return null; }
  }
  async function hash(pin){
    try{
      const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('kumo:'+pin));
      return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
    }catch(e){ return 'x'+pin.split('').reduce((a,c)=>a*31+c.charCodeAt(0),7); }
  }
  function modal(title,note,btn){
    return new Promise(resolve=>{
      const d=document.createElement('div');
      d.style.cssText='position:fixed;inset:0;background:rgba(20,35,50,.55);z-index:99999;display:flex;align-items:center;justify-content:center;padding:20px';
      d.innerHTML='<div style="background:#fff;color:#1b2b3a;border-radius:20px;padding:24px;max-width:340px;width:100%;text-align:center;font-family:-apple-system,sans-serif">'
        +'<div style="font-size:19px;font-weight:700;margin-bottom:6px">'+title+'</div>'
        +'<div style="font-size:13px;color:#5e7384;margin-bottom:14px">'+note+'</div>'
        +'<input type="password" inputmode="numeric" autocomplete="off" maxlength="8" style="font-size:28px;letter-spacing:8px;text-align:center;width:100%;box-sizing:border-box;padding:10px;border:2px solid #cbdce6;border-radius:12px">'
        +'<div class="err" style="color:#c0392b;font-size:13px;min-height:18px;margin:6px 0"></div>'
        +'<button class="ok" style="font-size:17px;font-weight:700;padding:12px 22px;border:0;border-radius:12px;background:#1677c8;color:#fff;margin-right:8px">'+btn+'</button>'
        +'<button class="ng" style="font-size:17px;padding:12px 18px;border:1px solid #cbdce6;border-radius:12px;background:#fff">やめる</button></div>';
      document.body.appendChild(d);
      const inp=d.querySelector('input'); inp.focus();
      const done=v=>{ d.remove(); resolve(v); };
      d.querySelector('.ok').onclick=()=>done(inp.value.trim());
      d.querySelector('.ng').onclick=()=>done(null);
      inp.addEventListener('keydown',e=>{ if(e.key==='Enter') done(inp.value.trim()); });
      d._err=m=>{ d.querySelector('.err').textContent=m; };
    });
  }
  async function requireParentPin(){
    if(Date.now()<unlockedUntil) return true;
    const sp=sansuuPin(), stored=(()=>{try{return localStorage.getItem(KEY)}catch(e){return null}})();
    if(!sp && !stored){
      const a=await modal('👪 おうちの人用PINを決める','最初だけです。4〜8桁の数字を入れてください。子どもには教えないでください。','決める');
      if(a===null) return false;
      if(!/^\d{4,8}$/.test(a)){ alert('4〜8桁の数字でお願いします。'); return false; }
      const b=await modal('👪 もう一度','確認のため、同じPINを入れてください。','OK');
      if(b!==a){ alert('PINが合いませんでした。'); return false; }
      try{ localStorage.setItem(KEY,await hash(a)); }catch(e){}
      unlockedUntil=Date.now()+UNLOCK_MS; return true;
    }
    for(let i=0;i<3;i++){
      const v=await modal('👪 おうちの人用', sp?'さんすうと同じ保護者PINを入れてください。':'PINを入れてください。','ひらく');
      if(v===null) return false;
      const ok = sp ? (v===sp) : ((await hash(v))===stored);
      if(ok){ unlockedUntil=Date.now()+UNLOCK_MS; return true; }
      if(i<2) alert('PINが違います。');
    }
    alert('PINが合いませんでした。'); return false;
  }
  window.requireParentPin=requireParentPin;
  window.parentGateDetails=function(e){
    const det=e.currentTarget.parentElement;
    if(det.open) return true;
    e.preventDefault();
    requireParentPin().then(ok=>{ if(ok) det.open=true; });
    return false;
  };
})();
