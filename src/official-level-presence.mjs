// Official membership is separate from observed/estimated position evidence.
const sortCharts=(a,b)=>("SDC".indexOf(a[0])-"SDC".indexOf(b[0]))||Number(a.slice(1))-Number(b.slice(1));
const sortTitles=titles=>[...new Set(titles)].sort((a,b)=>a<b?-1:a>b?1:0);
const filters=["all","normal","nofull","nofullremix"];
const categoryRank={KPOP:0,ORIGINAL:1,WORLDMUSIC:2,JMUSIC:2,XROSS:3};
const compare=(a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2];

// Older clients called this after applying live overrides. A pending registration
// is not evidence to erase an existing coordinate. Preserve the received snapshot.
export function clearPendingLevelPositions(){return false;}

function completeObservedList(contract,level,additions){
  const {finder,navIndex:nav}=contract,entries=finder.levelSongs[level]??[];
  const estimated=finder.estimated?.levels;
  if(!estimated||!entries.length||additions.some(t=>!entries.some(e=>e.t===t))||entries.some(e=>(estimated[e.t]??[]).includes(level)))return false;
  for(const filter of ["normal","all"]){
    const total=finder.levelTotals[level]?.[filter];
    if(!Number.isInteger(total)||total<2||nav.levelTotals[level]?.[filter]!==total)return false;
    const positions=entries.map(e=>e.f[filter]).filter(n=>n!==undefined).sort((a,b)=>a-b);
    if(positions.length!==total-1||positions.some((n,i)=>n!==i+2))return false;
    if(additions.some(t=>!Number.isInteger(entries.find(e=>e.t===t)?.f[filter])))return false;
    if(entries.some(e=>e.f[filter]!==undefined&&nav.levels[e.t+"|"+level]?.[filter]!==e.f[filter]))return false;
  }
  return true;
}

// Existing source order: category block, newest series, full-series position.
// Match the observed order as a constraint on each new title's insertion gap.
function projectLevel(contract,level,additions,previous){
  const {finder,navIndex:nav}=contract;
  const oldRows=finder.levelSongs[level]??[];
  const oldTotals=finder.levelTotals[level]??{};
  const priorPositions=Object.fromEntries(oldRows.map(e=>[e.t,{...e.f}]));
  const priorEstimated=oldRows.filter(e=>(finder.estimated?.levels?.[e.t]??[]).includes(level)).map(e=>e.t);
  const titles=sortTitles([...(previous?.titles??[]),...oldRows.map(e=>e.t),...additions]);
  const pending={titles,additions:sortTitles(additions),previousPositions:priorPositions,previousTotals:{...oldTotals},previousEstimated:priorEstimated,estimatedFilters:[]};
  const newest=(finder.seriesOrder??[]).slice().reverse();
  function key(title){
    const s=nav.series[title];const category=categoryRank[nav.genre?.[title]];
    const z=newest.indexOf(s?.zone);const n=s?.pos?.all;
    return Number.isInteger(category)&&z>=0&&Number.isSafeInteger(n)&&n>0?[category,z,n]:null;
  }
  const next=new Map(oldRows.map(e=>[e.t,{t:e.t,f:{...e.f}}]));
  const totals={...oldTotals};
  for(const filter of filters){
    const total=oldTotals[filter];
    const old=oldRows.filter(e=>Number.isInteger(e.f[filter])).sort((a,b)=>a.f[filter]-b.f[filter]);
    if(!Number.isInteger(total)||old.length!==total-1||old.some((e,i)=>e.f[filter]!==i+2))continue;
    const oldKeys=old.map(e=>key(e.t));
    if(oldKeys.some(k=>!k))continue;
    const already=new Set(old.map(e=>e.t));
    const needed=additions.filter(t=>!already.has(t));
    if(needed.some(t=>!nav.series[t]?.pos?.all||!key(t)))continue;
    const eligible=needed.filter(t=>Number.isInteger(nav.series[t].pos[filter]));
    const inserts=[];let valid=true;
    for(const title of eligible){
      const k=key(title);
      let lower=0,upper=old.length;
      for(let i=0;i<oldKeys.length;i++){
        const cmp=compare(oldKeys[i],k);
        if(cmp===0){valid=false;break;}
        if(cmp<0)lower=Math.max(lower,i+1);
        else upper=Math.min(upper,i);
      }
      if(lower!==upper||inserts.some(x=>compare(x.key,k)===0)){valid=false;break;}
      inserts.push({title,gap:lower,key:k});
    }
    if(!valid)continue;
    inserts.sort((a,b)=>a.gap-b.gap||compare(a.key,b.key));
    const sequence=[];
    for(let i=0;i<=old.length;i++){
      for(const row of inserts.filter(x=>x.gap===i))sequence.push(row.title);
      if(i<old.length)sequence.push(old[i].t);
    }
    // Expected coverage rather than a convenient count: every old row remains.
    if(sequence.length!==old.length+eligible.length||old.some(e=>!sequence.includes(e.t)))throw Error("기존 난이도존 곡 누락");
    for(let i=0;i<sequence.length;i++){
      const title=sequence[i];const row=next.get(title)??{t:title,f:{}};
      row.f[filter]=i+2;next.set(title,row);
    }
    totals[filter]=sequence.length+1;
    pending.estimatedFilters.push(filter);
  }
  const entries=[...next.values()].sort((a,b)=>(a.f.all??Infinity)-(b.f.all??Infinity));
  finder.levelSongs[level]=entries;finder.levelTotals[level]=totals;nav.levelTotals[level]={...totals};
  for(const e of entries){
    nav.levels[e.t+"|"+level]={...e.f};
    if(pending.estimatedFilters.length){
      finder.estimated??={series:[],levels:{},categories:{}};
      const prior=finder.estimated.levels[e.t]??[];
      if(!prior.includes(level))finder.estimated.levels[e.t]=[...prior,level];
    }
  }
  finder.pendingLevelPositions[level]=pending;
}

export function applyOfficialChartPresence(contract,evidence){
  const {finder,navIndex:nav}=contract;
  const songTitles=new Set(contract.songs.map(song=>song.title)),groups=new Map();let changed=false;
  finder.chartsOf??={};finder.pendingLevelPositions??={};
  for(const row of evidence){
    if(!songTitles.has(row.title)||!/^[SD]\d+$/.test(row.chart)||!/^[a-f0-9]{64}$/.test(row.sha256)||!Number.isInteger(row.notice))throw Error("공식 추가 채보의 곡·난도·출처 확인 필요");
    for(const charts of [nav.chartsOf,finder.chartsOf]){const known=charts[row.title]??[];if(!known.includes(row.chart)){charts[row.title]=[...known,row.chart].sort(sortCharts);changed=true;}}
    const level=nav.levelFold[row.chart]??row.chart;if(!groups.has(level))groups.set(level,[]);groups.get(level).push(row.title);
  }
  for(const [level,newTitles] of groups){
    const previous=finder.pendingLevelPositions[level],additions=sortTitles(newTitles);
    if(completeObservedList(contract,level,additions)){if(previous){delete finder.pendingLevelPositions[level];changed=true;}continue;}
    // A projected snapshot is already marked provisional. Only a new raw baseline
    // may establish a fresh prior position set; never re-project its estimates.
    if(previous?.previousPositions){
      if(JSON.stringify(previous.additions)!==JSON.stringify(additions))throw Error("공식 추가 목록 변경: 이전 관측 원천부터 재생성 필요");
      continue;
    }
    projectLevel(contract,level,additions,previous);changed=true;
  }
  return changed;
}
