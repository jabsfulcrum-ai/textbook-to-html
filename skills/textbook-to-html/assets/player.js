'use strict';
const $=id=>document.getElementById(id);
const data=JSON.parse($('data').textContent);
const scenes=data.chapters.flatMap(ch=>ch.scenes.map(s=>({...s,ch,state:{}})));
const names={predict:'预判',steps:'推导',compare:'对照',pendulum:'实验',curve:'读图',quiz:'检验',return:'回到原题'};
const stage=$('stage'), panel=$('panel'), wheel=$('wheel'), total=scenes.length;
let pos=0, back=null, stop=()=>{}, stepBy=null, opener=null;
const current=()=>scenes[pos], refIndex=(s,id)=>scenes.findIndex(t=>t.ch===s.ch&&t.id===id);
const el=(tag,parent,txt,cls)=>{
  const node=document.createElement(tag);
  if(txt!=null)node.textContent=txt;
  if(cls)node.className=cls;
  if(parent)parent.append(node);
  return node;
};
function svg(tag,parent,attrs){
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  Object.entries(attrs).forEach(([k,v])=>node.setAttribute(k,v));
  parent.append(node);
  return node;
}
function btn(parent,txt,action,cls){
  const b=el('button',parent,txt,cls);
  b.onclick=action;
  return b;
}
function go(n,review=null){
  if(n<0||n>=total)return;
  stop(); stop=()=>{};stepBy=null;
  panel.close();wheel.close();pos=n;back=review;
  const s=current(), st=s.state;
  $('book').textContent=data.title;
  $('part').textContent=s.ch.chapter+'  /  '+s.ch.title;
  $('prev').disabled=!pos;$('next').disabled=pos===total-1;
  $('next').textContent=pos===total-1?'已到末幕':s.ch!==scenes[pos+1].ch?'下一章 →':'下一幕 →';
  $('count').textContent=$('hub').textContent=(pos+1)+' / '+total;
  $('track').style.width=((pos+1)/total*100)+'%';
  $('back').hidden=back==null;
  stage.replaceChildren();stage.dataset.type=s.type;
  const lead=el('section',stage), area=el('article',stage);
  el('div',lead,'CH. '+s.ch.chapter+'   /   '+names[s.type],'tag');
  el('h1',lead,s.title);
  el('p',lead,s.body);
  el('cite',lead,'教材  ·  PDF 第 '+s.pages.join('、')+' 页');
  if(s.options){
    const buttons=s.options.map((o,i)=>{
      const b=btn(area,null,()=>{st.choice=i;showAnswer()},'option');
      b.dataset.choice=i;
      el('span',b,String.fromCharCode(65+i),'serial');el('span',b,o);
      return b;
    });
    const feedback=el('p',area,null,'feedback');
    feedback.setAttribute('aria-live','polite');
    function showAnswer(){
      buttons.forEach((b,i)=>{b.classList.toggle('active',i===st.choice);b.setAttribute('aria-pressed',i===st.choice)});
      feedback.replaceChildren();
      if(s.type==='predict'){
        feedback.textContent=st.choice==null?'可以先跳过。章末再看这次判断。':'已记下初猜。带着它去找证据。';
      }else if(st.choice!=null){
        el('span',feedback,(s.correct===st.choice?'判断正确。':'再看证据。')+s.why+' ');
        btn(feedback,'回看证据 ↗',()=>go(refIndex(s,s.ref),pos),'bordered');
      }
    }
    showAnswer();
  }else if(s.type==='return'){
    const p=scenes[refIndex(s,s.ref)];
    const box=el('div',area,null,'verdict');box.id='verdict';
    el('small',box,'你的初猜');
    el('h2',box,p.options[p.state.choice]??'未作选择');
    el('div',box,'核对结果','tag');
    el('h2',box,p.options[s.correct]);
    el('p',box,s.why);
    const row=el('div',area,null,'steps');
    btn(row,'再猜一次',()=>{p.state={};go(scenes.indexOf(p))});
    btn(row,'回总览',overview);
  }else if(s.steps)steps(s,area);
  else if(s.type==='curve')curve(s,area);
  else if(s.type==='pendulum')pendulum(s,area);
  window.scrollTo(0,0);
  stage.focus({preventScroll:true});
}
function steps(s,area){
  const st=s.state;st.step??=0;
  const box=el('div',area,null,'sheet');
  box.setAttribute('aria-live','polite');
  const row=el('div',area,null,'steps');
  const bs=s.steps.map((step,i)=>{
    const b=btn(row,(i+1)+'  '+step.label,()=>draw(i));b.dataset.step=i;return b;
  });
  function draw(i){
    if(i<0||i>=s.steps.length)return false;
    const old=new Map(Array.from(box.querySelectorAll('.item'),n=>[n.dataset.id,n.getBoundingClientRect()]));
    st.step=i;
    bs.forEach((b,j)=>b.setAttribute('aria-pressed',j===i));
    box.replaceChildren();
    const step=s.steps[i];
    if(step.image){
      const img=el('img',el('figure',box));img.alt=step.alt;img.src=step.image;
    }else el('h2',box,step.label);
    if(step.tokens){
      const eq=el('div',box,null,'equation');
      for(const [key,text] of step.tokens){
        const item=el('span',eq,text,'item');item.dataset.id=key;
      }
    }
    el('p',box,step.why);
    if(old.size&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      box.querySelectorAll('.item').forEach(n=>{
        const a=old.get(n.dataset.id),b=n.getBoundingClientRect();
        n.animate(a?[{transform:'translate('+(a.x-b.x)+'px,'+(a.y-b.y)+'px)'},{transform:'none'}]:
                  [{opacity:0},{opacity:1}],{duration:510,easing:'cubic-bezier(.2,.65,.3,1)'});
      });
    }
    return true;
  }
  stepBy=d=>draw(st.step+d);draw(st.step);
}
function range(parent,label,max,value,fn){
  const r=el('input',parent);
  r.type='range';r.min=0;r.max=max;r.step=1;r.value=value;
  r.setAttribute('aria-label',label);
  r.oninput=()=>fn(+r.value);
  return r;
}
function curve(s,area){
  const pts=s.points, st=s.state;st.point??=0;
  const pic=svg('svg',area,{class:'plot',viewBox:'0 0 560 320',role:'img','aria-label':s.x+' 与 '+s.y+' 的取样点'});
  const ys=pts.map(p=>p[1]),low=Math.min(...ys),hi=Math.max(...ys);
  const x=v=>99+425*(v-pts[0][0])/(pts.at(-1)[0]-pts[0][0]);
  const y=v=>hi===low?145:243-196*(v-low)/(hi-low);
  const line=(x1,y1,x2,y2,dash='')=>svg('line',pic,{x1,y1,x2,y2,stroke:'var(--soft)','stroke-dasharray':dash});
  line(83,28,83,267);line(83,267,545,267);
  const label=(a,b,txt,anchor)=>svg('text',pic,{x:a,y:b,'text-anchor':anchor,'font-size':19,fill:'currentColor'}).textContent=txt;
  label(83,16,s.y,'start');label(540,318,s.x,'end');
  const fmt=n=>Number(n.toPrecision(4)).toString().replace('-','−');
  for(const v of new Set([low,hi])){
    line(83,y(v),541,y(v),'2 8');
    label(74,y(v)+6,fmt(v),'end');
  }
  pts.forEach(([a],i)=>{
    if(i===0||i===pts.length-1||pts.length<=5){
      line(x(a),267,x(a),273);
      label(x(a),293,fmt(a),'middle');
    }
  });
  for(const [a,b] of pts)svg('circle',pic,{cx:x(a),cy:y(b),r:4,fill:'currentColor'});
  const vertical=line(0,0,0,267,'5 5'),horizontal=line(83,0,0,0,'5 5');
  const dot=svg('circle',pic,{r:9,fill:'var(--mark)'});
  const out=el('output',el('div',area,null,'legend'));
  const slider=range(area,s.x,pts.length-1,st.point,i=>draw(i));
  el('small',area,s.origin);
  function draw(i){
    const [a,b]=pts[i];st.point=i;
    const cx=x(a),cy=y(b);
    dot.setAttribute('cx',cx);dot.setAttribute('cy',cy);
    vertical.setAttribute('x1',cx);vertical.setAttribute('x2',cx);vertical.setAttribute('y1',cy);
    horizontal.setAttribute('x2',cx);horizontal.setAttribute('y1',cy);horizontal.setAttribute('y2',cy);
    out.replaceChildren();
    el('span',out,s.x+' = '+a);out.append(' · ');el('span',out,s.y+' = '+b);
    slider.setAttribute('aria-valuetext',out.textContent);
  }
  draw(st.point);stepBy=d=>{const i=st.point+d;if(!pts[i])return false;slider.value=i;draw(i);return true};
}
// The bob starts at the bottom moving right. Same nonlinear model as the Blender keyframes.
function orbit(){
  const g=9.80665,h=1/1200,acc=a=>-g*Math.sin(a);
  let a=0,w=2*Math.sqrt(g)*Math.sin(Math.PI/36);
  const path=[0];
  while(path.length<3600){
    const b=a+w*h/2,u=w+acc(a)*h/2,c=a+u*h/2,v=w+acc(b)*h/2,d=a+v*h,z=w+acc(c)*h;
    a+=h*(w+2*u+2*v+z)/6;
    w+=h*(acc(path.at(-1))+2*acc(b)+2*acc(c)+acc(d))/6;
    if(path.at(-1)<0&&a>=0)break;
    path.push(a);
  }
  const T=(path.length-1+path.at(-1)/(path.at(-1)-a))*h;
  path.push(a);
  return {T,at(t){const f=t/h,i=Math.floor(f);return (path[i]+(path[i+1]-path[i])*(f-i))*180/Math.PI}};
}
function pendulum(s,area){
  const st=s.state;st.tick??=0;
  const {T,at}=orbit();
  const pic=svg('svg',area,{class:'model',viewBox:'0 0 800 640',role:'img','aria-label':'单摆的摆线和摆球绕顶端橙色标记转动'});
  const layers=s.layers.map(href=>svg('image',pic,{href,width:800,height:640}));
  const bar=el('div',area,null,'legend'), run=btn(bar,'播放',toggle,'ink'),out=el('output',bar);
  const slider=range(area,'周期进度',1000,st.tick,i=>{pause();draw(i)});
  el('small',area,'L = 1 m  ·  振幅 10°  ·  g = 9.80665 m/s²  ·  无阻尼数值解');
  let raf=0;
  function draw(i){
    st.tick=i;slider.value=i;
    const t=i*T/1000,deg=at(t);
    layers[1].setAttribute('transform','rotate('+(-deg)+' 400 112)');
    out.textContent='t = '+t.toFixed(3)+' s   θ = '+(Math.abs(deg)<.05?'0.0':deg.toFixed(1))+'°';
    slider.setAttribute('aria-valuetext',out.textContent);
  }
  function pause(){cancelAnimationFrame(raf);raf=0;run.textContent='播放'}
  function toggle(){
    if(raf)return pause();
    const start=performance.now()-(st.tick===1000?0:st.tick*T);
    run.textContent='暂停';
    function frame(now){
      draw(Math.min(1000,Math.max(0,Math.round((now-start)/T))));
      if(st.tick>=1000)pause();else raf=requestAnimationFrame(frame);
    }
    raf=requestAnimationFrame(frame);
  }
  stop=pause;draw(st.tick);
  stepBy=d=>{if(d===1){toggle();return true}pause();draw(0);return true};
}

function pop(title){
  stop();wheel.close();opener=document.activeElement;
  $('pt').textContent=title;
  $('info').replaceChildren();
  panel.showModal();panel.scrollTop=0;
  return $('info');
}
function overview(){
  const root=pop('全课总览');
  data.chapters.forEach(ch=>{
    el('h3',root,ch.chapter+'  ·  '+ch.title);
    el('p',root,ch.goal);
    scenes.forEach((s,i)=>{
      if(s.ch!==ch)return;
      const b=btn(root,'',()=>go(i),'jump'+(i===pos?' active':''));
      el('span',b,String(i+1).padStart(2,'0'),'serial');
      el('span',b,s.title+(s.state.choice!=null?'  ✓':''));
    });
  });
  el('small',root,'← → 切幕　空格逐步操作　Shift + 空格回退　G 总览　N 笔记　Q 问答　D 主题　F 全屏　R 复原　触屏长按打开圆盘');
}
function notes(){
  const s=current(),box=pop(data.teacher?'讲者笔记':'学习笔记');
  el('small',box,s.ch.title+'  ·  PDF 第 '+s.pages.join('、')+' 页');
  el('h3',box,s.title);
  el('p',box,s.notes||s.ch.goal);
  if(data.teacher)el('small',box,'本幕建议 '+s.seconds+' 秒');
  el('h3',box,'本章记录');
  const p=scenes.find(x=>x.ch===s.ch&&x.type==='predict');
  el('p',box,'初猜  ·  '+(p.options[p.state.choice]??'还未选择'));
  const recorded=scenes.filter(x=>x.ch===s.ch&&x.type==='quiz'&&x.state.choice!=null);
  for(const q of recorded)btn(box,q.title+'  /  '+(q.correct===q.state.choice?'已答对':'再试一次'),()=>go(scenes.indexOf(q)),'jump');
  el('small',box,'进度保留在当前页面，刷新后重新开始。');
}
function questions(){
  const box=pop('课堂问答');
  const here=current();
  for(const s of [here,...scenes.filter(x=>x!==here&&x.ch===here.ch)]){
    for(const item of s.qa){
      const details=el('details',box);
      el('summary',details,(here===s?'本幕 · ':'')+item.q);
      el('p',details,item.a);
      btn(details,'回看  /  '+s.title,()=>go(scenes.indexOf(s),here.type==='quiz'&&s!==here?pos:null),'bordered');
    }
  }
}
$('prev').onclick=()=>go(pos-1);
$('next').onclick=()=>go(pos+1);
$('back').onclick=()=>go(back);
$('undo').onclick=()=>{current().state={};go(pos,back)};
$('notes').onclick=notes;$('qa').onclick=questions;
$('count').onclick=$('grid').onclick=overview;
$('close').onclick=()=>panel.close();
panel.addEventListener('close',()=>{if(opener?.isConnected&&document.activeElement===document.body)opener.focus()});
panel.addEventListener('click',e=>{if(e.target===panel&&!inside(e,panel))panel.close()});
$('theme').onclick=()=>{
  const dark=document.documentElement.classList.toggle('dark');
  $('theme').textContent=dark?'浅色':'深色';
};
$('full').onclick=async()=>{
  if(document.fullscreenElement)return document.exitFullscreen();
  try{await document.documentElement.requestFullscreen()}catch{
    el('p',pop('全屏'),'当前浏览器不支持网页全屏。可用系统全屏或旋转设备。');
  }
};
document.addEventListener('fullscreenchange',()=>{$('full').textContent=document.fullscreenElement?'退出全屏':'全屏'});
document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelHold();stop()}});
document.addEventListener('keydown',e=>{
  if(panel.open||wheel.open||e.altKey||e.metaKey||e.ctrlKey||e.target.closest('input,textarea,select'))return;
  const target={g:'grid',n:'notes',q:'qa',d:'theme',f:'full',r:'undo',ArrowLeft:'prev',ArrowRight:'next'}[e.key.length===1?e.key.toLowerCase():e.key];
  if(target){e.preventDefault();$(target).click()}
  if(e.key===' '&&!e.target.closest('button')){
    e.preventDefault();
    const d=e.shiftKey?-1:1;
    if(!stepBy?.(d))go(pos+d);
  }
});
function inside(e,node){
  const r=node.getBoundingClientRect();
  return e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;
}
let hold=null;
const routes=['qa','theme','notes','grid'];
function mark(dir){
  for(const b of wheel.querySelectorAll('[data-go]'))b.classList.toggle('active',b.dataset.go===dir);
}
function cancelHold(){
  if(hold){clearTimeout(hold.timer);hold=null}
  wheel.close();mark(null);
}
function choose(route){
  cancelHold();
  if(route)$(route).click();
}
function direction(dx,dy){
  return routes[(Math.round(Math.atan2(dy,dx)*2/Math.PI)+4)%4];
}
function openWheel(){
  stop();
  const d=Math.min(282,innerHeight-20,innerWidth-20);
  $('mode').textContent=$('theme').textContent;
  wheel.style.setProperty('--d',d+'px');
  wheel.style.left=Math.min(innerWidth-d-10,Math.max(10,hold.x-d/2))+'px';
  wheel.style.top=Math.min(innerHeight-d-10,Math.max(10,hold.y-d/2))+'px';
  wheel.showModal();$('hub').focus({preventScroll:true});
}
document.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||hold){cancelHold();return}
  if(!['touch','pen'].includes(e.pointerType)||panel.open||wheel.open||
     !stage.contains(e.target)||e.target.closest('button,a,input,summary,select,textarea,[contenteditable]'))return;
  hold={x:e.clientX,y:e.clientY,id:e.pointerId,timer:setTimeout(openWheel,440)};
});
document.addEventListener('pointermove',e=>{
  if(!hold||hold.id!==e.pointerId)return;
  const x=e.clientX-hold.x,y=e.clientY-hold.y,dist=Math.hypot(x,y);
  if(!wheel.open){if(dist>10)cancelHold();return}
  hold.dir=dist>34&&dist<190?direction(x,y):null;mark(hold.dir);
});
document.addEventListener('touchmove',e=>{if(wheel.open&&e.cancelable)e.preventDefault()},{passive:false});
document.addEventListener('pointerup',e=>{
  if(!hold||hold.id!==e.pointerId)return;
  clearTimeout(hold.timer);
  const dir=hold.dir;hold=null;
  if(wheel.open){
    // The original touch may synthesize a click after the menu changes.
    const suppress=ev=>{ev.preventDefault();ev.stopImmediatePropagation()};
    document.addEventListener('click',suppress,{once:true,capture:true});
    setTimeout(()=>document.removeEventListener('click',suppress,true),100);
    if(dir)choose(dir);
  }
});
wheel.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(b)return choose(b.dataset.go);
  const r=wheel.getBoundingClientRect(),x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2;
  choose(Math.hypot(x,y)<r.width/2?direction(x,y):null);
});
stage.addEventListener('contextmenu',e=>{if(hold||wheel.open)e.preventDefault()});
document.addEventListener('pointercancel',cancelHold);
window.addEventListener('resize',cancelHold);
window.addEventListener('blur',cancelHold);
wheel.addEventListener('cancel',cancelHold);
go(0);
