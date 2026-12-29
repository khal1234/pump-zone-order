const literal = value => String(value).normalize("NFC").trim().replace(/\s+/g," ").toLowerCase();
export function applyTitleAliases(contract,evidence){
  if(!evidence||! /^[a-f0-9]{64}$/.test(evidence.sourceSHA256||"")||!evidence.aliases||typeof evidence.aliases!=="object"||Array.isArray(evidence.aliases))
    throw Error("영문 제목 근거 형식 확인 필요");
  const nav=contract.navIndex, titles=new Set(contract.songs.map(s=>s.title));
  nav.alias??={};
  const seen=new Map();
  for(const title of titles){
    const key=literal(title);
    if(!seen.has(key))seen.set(key,new Set());seen.get(key).add(title);
  }
  for(const [alias,title]of Object.entries(nav.alias??{})){
    const key=literal(alias);
    if(!seen.has(key))seen.set(key,new Set());seen.get(key).add(title);
  }
  let changed=false;
  for(const [alias,title]of Object.entries(evidence.aliases)){
    const key=literal(alias);
    if(!key||!titles.has(title)||(seen.has(key)&&[...seen.get(key)].some(t=>t!==title)))
      throw Error("영문 제목 중복 또는 곡 연결 근거 확인 필요");
    if(!seen.has(key))seen.set(key,new Set());seen.get(key).add(title);
    if(nav.alias[alias]!==title){nav.alias[alias]=title;changed=true;}
  }
  return changed;
}
