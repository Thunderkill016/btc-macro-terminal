const byId = id => document.getElementById(id);
const when = ms => Number.isFinite(new Date(ms).getTime()) && ms ? new Date(ms).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}) : '—';
function add(parent,tag,text) {
  const child = document.createElement(tag);
  child.textContent = text;
  parent.append(child);
  return child;
}
let tab=0, data=[], stats={};
function render(){
  const list = byId('list');
  list.replaceChildren();
  if(tab===4){
    for(const row of stats.archive||[]){
      const el=add(list,'article','');
      add(el,'strong',when(row.timeMs)+' · '+row.score+'/100');
      const a=add(add(el,'h3',''),'a',row.titleVi||row.title);
      if(row.link.startsWith('https://')){a.href=row.link;a.rel='noopener noreferrer';a.target='_blank'}
    }
  }else if(tab===3){
    for(const row of stats.calendar||[]) {
      const el = add(list,'article','');
      add(el,'strong',when(row.releaseAt));
      add(el,'span',row.event||row.name||row.title||row.indicator||'');
    }
  } else for(const item of data){
    const risk=item.risk||{};
    if(tab===1&&!risk.shock || tab===2&&!risk.verified)continue;
    const el=add(list,'article','');
    const level=risk.level||item.impactLevel;
    add(el,'strong',level+(risk.score!=null?' · '+risk.score+'/100':'')).dataset.level=level;
    add(el,'small',when(item.timeMs)+' · '+item.source+(risk.verified?' · Đủ nguồn theo quy tắc':' · Chờ đối chiếu'));
    const title=add(el,'h3','');
    const a=add(title,'a',item.titleVi||item.title);
    if(/^https:\/\//.test(item.link)){a.href=item.link;a.rel='noopener noreferrer';a.target='_blank'}
    if(risk.shock)add(el,'p','Theo dõi nguồn cung năng lượng, nhu cầu trú ẩn và biến động BTC. Chưa xác định chiều giá.');
    const obs=stats.observations?.find(x=>x.id===item.id);
    if(obs?.observedAt)add(el,'div','BTC từ '+when(obs.observedAt)+' · '+[5,15,60,240].map(m=>obs.moves?.[m]?obs.moves[m].minutes+'′ '+obs.moves[m].pct+'%':m+'′ —').join('   /   '));
  }
  if(!list.children.length)add(list,'p','Chưa có dữ liệu cho mục này.');
}
document.querySelectorAll('button').forEach((button,i)=>button.onclick=()=>{
  tab=i;document.querySelectorAll('button').forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));render();
});
async function load(){
  try{
    const [news,health]=await Promise.all(['/api/news','/api/v1/news-status'].map(async url=>{
      const r=await fetch(url);if(!r.ok)throw Error();return r.json();
    }));
    data=news;stats=health;
    const stale=!(Date.now()-stats.refreshed<25*60000 && Date.now()-stats.thunderfeed<25*60000);
    byId('health').className=stale?'warn':'';
    byId('health').textContent=(stale?'Dữ liệu trễ · ':'')+'Edge '+when(stats.refreshed)+' · ThunderFeed '+when(stats.thunderfeed)+' · '+data.length+' tin · Audit '+(stats.audit?'✓':'—')+' · Radar '+(stats.reader?'✓':'—');
    byId('prices').replaceChildren();
    for(const m of stats.markets||[]){
      const cell=add(byId('prices'),'div',m.ticker);
      add(cell,'b',m.close?.toLocaleString('vi-VN')??'—');
      add(cell,'small',(m.dayChangePct==null?'—':m.dayChangePct+'%')+' · '+when(m.closeDate));
    }
    for(const m of stats.macro||[]){
      const cell=add(byId('prices'),'div',m.seriesCode);
      add(cell,'b',m.value??'—');
      add(cell,'small',m.obsDate||'—');
    }
    render();
  }catch{byId('health').className='warn';byId('health').textContent='Không thể đồng bộ. Sẽ thử lại sau 3 phút.'}
}
load();setInterval(()=>{if(!document.hidden)load()},180000);
