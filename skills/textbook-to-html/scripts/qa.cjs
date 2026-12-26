#!/usr/bin/env node
// Smoke and interaction checks for the offline textbook player.
// node qa.cjs dist/student.html --out proof [--viewports 1280x720,390x844]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { parseArgs } = require('node:util');

const usage = 'node qa.cjs student.html --out proof [--viewports 1280x720,390x844,1440x900,1920x1080]';
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    viewports: { type: 'string', default: '1280x720,390x844,1440x900,1920x1080' },
    help: { type: 'boolean', short: 'h' }
  }
});
if (values.help) { console.log(usage); process.exit(0); }
if (!values.out || positionals.length !== 1) { console.error(usage); process.exit(2); }
const file = fs.realpathSync(positionals[0]);
const source = pathToFileURL(file).href;
const output = path.resolve(values.out);
const views = [...new Set(values.viewports.split(','))].map(spec => {
  if (!/^[1-9]\d{1,4}x[1-9]\d{1,4}$/.test(spec)) throw Error(usage);
  const [width, height] = spec.split('x').map(Number);
  return {width, height};
});
fs.mkdirSync(output, {recursive:true});
const report = {
  schema: 'chapter-qa/1', created: new Date().toISOString(), file: path.basename(file),
  sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
  channel:'chrome', offline:true, passed:false, viewports:[], errors:[],
  manualReview: [
    '对照截图与原页，检查图例、上下标、文字遮挡、明暗主题及窄屏阅读。',
    '核实物理条件、数字与引文出处。自动检测只检查浏览器可观察的结果。',
    '窄屏使用 Chrome 触摸模拟，真机手势仍需单独确认。'
  ]
};
const writeReport = () => fs.writeFileSync(path.join(output,'report.json'), JSON.stringify(report,null,2)+'\n');
const normalize = s => String(s ?? '').normalize('NFC').replace(/\s+/g,' ').trim();
const safe = e => String(e?.message || e)
  .replaceAll(file,'[course]').replace(/file:\/\/[^\s"'<>]+/g,'[local file]')
  .replace(/data:[^\s"'<>]{50,}/g,'[embedded data]').replace(/\/Users\/[^/\s]+/g,'[home]').slice(0,700);
const check = (ok, why) => { if (!ok) throw new Error(why); };
const pad = n => String(n).padStart(3,'0');

async function settle(page) {
  // Wait for finite transitions, including the next paint. Ignore looping demos.
  await page.evaluate(async () => {
    const paint = () => new Promise(resolve => requestAnimationFrame(resolve));
    await paint();
    const animations = document.getAnimations().filter(a => {
      const end = a.effect?.getComputedTiming().endTime;
      return a.playState==='running' && Number.isFinite(end) && end<=2000;
    });
    if (animations.length) await Promise.race([
      Promise.allSettled(animations.map(a => a.finished)), new Promise(r=>setTimeout(r,2100))
    ]);
    await paint();
  });
}

async function courseOutline(page) {
  // Keep the report and Node process free of source images, notes and full textbook excerpts.
  const outline = await page.locator('#data').evaluate(node => {
    const doc = JSON.parse(node.textContent);
    return {
      title:doc.title, teacher:doc.teacher, chapters:doc.chapters.map(chapter=>({
        title:chapter.title, scenes:chapter.scenes.map(s=>({
          id:s.id, title:s.title, type:s.type, options:s.options, points:s.points, x:s.x, y:s.y, model:s.model,
          steps:s.steps?.map(step=>({why:step.why,tokens:step.tokens,hasImage:Boolean(step.image)})), layers:s.layers?.length, ref:s.ref, correct:s.correct,
          hasNotes:Boolean(s.notes), qa:s.qa?.length
        }))
      }))
    };
  });
  check(outline.title && outline.chapters.length, '缺少标题或章节');
  for (const c of outline.chapters) {
    check(c.title && c.scenes.length>0, '空章节');
    check(new Set(c.scenes.map(s=>s.id)).size===c.scenes.length, '章内有重复幕号');
    for (const s of c.scenes) {
      check(s.id && s.title && s.type, '有幕缺少 ID、标题或类型');
      if (typeof outline.teacher==='boolean') check(outline.teacher===s.hasNotes, '讲者稿与版本不符 '+s.id);
    }
  }
  return outline;
}

async function sceneReady(page,scene) {
  await page.waitForFunction(({type,title}) => {
    const stage=document.querySelector('#stage');
    const heading=stage?.querySelector('h1');
    const tidy=t=>String(t || '').normalize('NFC').replace(/\s+/g,' ').trim();
    return stage?.dataset.type===type && heading && tidy(heading.textContent)===tidy(title);
  },{type:scene.type,title:scene.title},{timeout:3400});
  await settle(page);
  check(await page.locator('#stage h1:visible').count()===1,'未显示唯一幕标题');
}

async function inspect(page, expectedLayers) {
  const result=await page.locator('#stage').evaluate(async stage => {
    const visible=el=>{
      const rect=el.getBoundingClientRect(),style=getComputedStyle(el);
      return rect.width>0 && rect.height>0 && style.visibility!=='hidden' && style.display!=='none';
    };
    const images=[...stage.querySelectorAll('img,svg image')];
    const layers=await Promise.all(images.map(async el=>{
      const href=el.currentSrc || el.getAttribute('src') || el.getAttribute('href') || el.getAttribute('xlink:href') || '';
      const inline=href.startsWith('data:image/');
      const shown=visible(el);
      if (!inline) return {inline,shown,loaded:false};
      const image=el.tagName==='IMG'?el:new Image();
      if (image!==el) image.src=href;
      const loaded=await Promise.race([
        image.decode().then(()=>true,()=>false),new Promise(done=>setTimeout(()=>done(false),2500))
      ]);
      return {inline,shown,loaded,width:image.naturalWidth,height:image.naturalHeight};
    }));
    const heading=stage.querySelector('h1').getBoundingClientRect();
    const root=document.documentElement;
    return {
      layers, title:stage.querySelector('h1').textContent,
      pageWidth:root.clientWidth, pageScrollWidth:root.scrollWidth,
      stageWidth:stage.clientWidth,stageScrollWidth:stage.scrollWidth,
      stageHeight:stage.clientHeight,stageScrollHeight:stage.scrollHeight,
      titleLeft:Math.round(heading.left), titleRight:Math.round(heading.right),
      invalidNumber:/(?:\bNaN\b|\bInfinity\b|\bundefined\b)/.test(stage.innerText),
      invalidCanvas:[...stage.querySelectorAll('canvas')].some(el=>visible(el) && !(el.width && el.height))
    };
  });
  check(result.pageWidth>0 && result.pageScrollWidth<=result.pageWidth+2,
        '页面横向溢出 '+(result.pageScrollWidth-result.pageWidth)+' px');
  check(result.stageWidth>0 && result.stageScrollWidth<=result.stageWidth+2,
        '舞台横向溢出 '+(result.stageScrollWidth-result.stageWidth)+' px');
  check(result.titleLeft>=-2 && result.titleRight<=result.pageWidth+2,'标题超出左右边界');
  check(!result.invalidNumber && !result.invalidCanvas,'出现无效数字或空画布');
  check(result.layers.every(im=>im.inline && im.loaded && im.width && im.height),'图层未内嵌或解码失败');
  if (expectedLayers) {
    const visible=result.layers.filter(im=>im.shown);
    check(visible.length>=expectedLayers,'可见图层不足 '+visible.length+'/'+expectedLayers);
    check(new Set(visible.slice(0,expectedLayers).map(im=>im.width+'x'+im.height)).size===1,'摆的图层尺寸不一致');
  }
  return result;
}

async function signature(page) {
  return page.locator('#stage').evaluate(root=>JSON.stringify([
    root.innerText,
    [...root.querySelectorAll('button,input,[data-token],output')].map(el=>[
      el.className,el.getAttribute('aria-pressed'),el.getAttribute('aria-current'),
      el.disabled,el.value,el.getAttribute('data-active')
    ])
  ]));
}

async function runViewport(browser, viewport, index) {
  const {width,height}=viewport;
  const name=width+'x'+height, touch=width<=600;
  const view={...viewport, touch, reducedMotion:index<2?'reduce':'no-preference',
    checks:[],scenes:[],network:[],console:[],errors:[],screenshots:[]};
  report.viewports.push(view);
  const folder=path.join(output,name);
  fs.mkdirSync(folder,{recursive:true});
  const context=await browser.newContext({
    viewport,deviceScaleFactor:1,isMobile:touch,hasTouch:touch,reducedMotion:view.reducedMotion,
    offline:true,serviceWorkers:'block',acceptDownloads:false
  });
  let sceneNo=0, eventName='load', scenes=[];
  const fail = (where,error)=>{
    const record={viewport:name,scene:sceneNo,test:where,message:safe(error)};
    view.errors.push(record); report.errors.push(record);
  };
  async function test(label,fn) {
    eventName=label;
    const record={scene:sceneNo,test:label,pass:false};
    view.checks.push(record);
    try { await fn(); record.pass=true; return true; }
    catch (err) { fail(label,err); return false; }
  }
  const local = str=>str.split('#')[0]===source || /^(data:|blob:|about:)/.test(str);
  const rejected = new Set();
  function reject(url) {
    if (local(url) || rejected.has(url)) return;
    rejected.add(url);
    let endpoint='external';
    try { const u=new URL(url); endpoint=u.protocol+'//'+u.hostname; } catch {}
    view.network.push({scene:sceneNo,endpoint});
    fail('独立离线资源',endpoint);
  }
  context.on('request',req=>reject(req.url()));
  await context.route('**/*',async route=>{
    const url=route.request().url();
    if (local(url)) await route.continue();
    else { reject(url); await route.abort('blockedbyclient'); }
  });
  const page=await context.newPage();
  page.setDefaultTimeout(3100);
  page.on('websocket',ws=>reject(ws.url()));
  page.on('pageerror',err=>fail('脚本异常',err));
  page.on('console',msg=>{
    if (!['warning','error'].includes(msg.type())) return;
    view.console.push({type:msg.type(),scene:sceneNo,text:safe(msg.text())});
    if (msg.type()==='error') fail('控制台错误',msg.text());
  });
  page.on('dialog',async d=>{ fail('意外的浏览器弹窗',d.type()); await d.dismiss(); });
  const shot=async label=>{
    const fileName=label+'.png';
    await page.screenshot({path:path.join(folder,fileName),fullPage:true,timeout:8000});
    view.screenshots.push(name+'/'+fileName);
  };
  const activate=async locator=>{
    await locator.waitFor({state:'visible'});
    await locator.evaluate(el=>{
      if (el.closest('#stage')) el.scrollIntoView({block:'center',behavior:'instant'});
    });
    await settle(page);
    if (touch) await locator.tap();
    else await locator.click();
    await settle(page);
  };
  const press=async key=>{ await page.keyboard.press(key); await settle(page); };
  const tools=async()=>{
    for (const key of ['g','n','q']) {
      await test('键盘 '+key,async()=>{
        try {
          await press(key);
          const d=page.locator('dialog[open]:visible');
          await d.first().waitFor({state:'visible',timeout:1400});
          check((await d.count())===1 && normalize(await d.first().innerText()).length>1,'弹层内容为空');
          const title=page.locator('#pt');
          if (await title.isVisible()) {
            const text=normalize(await title.textContent());
            check(({g:/总览|索引|目录/,n:/笔记|讲稿|讲者|备注/,q:/问答|问题/})[key].test(text),'打开了错误的弹层 '+text);
          }
          if (key==='g') check(await page.locator('#info .jump').count()===scenes.length,'总览漏幕');
          if (key==='n') check(normalize(await page.locator('#info h3').first().innerText())===normalize(scenes[0].title),
                              '笔记未跟随当前幕');
          if (key==='q') {
            const first=page.locator('#info details').first();
            await activate(first.locator('summary'));
            check(await first.locator('p').isVisible() && normalize(await first.locator('p').innerText()),'问答未展开');
          }
          await shot('tool-'+key);
        } finally { await press('Escape'); }
        check(await page.locator('dialog[open]').count()===0,'Esc 未关闭弹层');
      });
    }
    await test(touch?'触屏长按标题打开圆盘':'鼠标长按不误触圆盘',async()=>{
      const h=page.locator('#stage h1');
      await h.scrollIntoViewIfNeeded(); await settle(page);
      const box=await h.boundingBox();
      check(box && box.width>0,'标题没有热区');
      const wheel=page.locator('#wheel');
      check(!(await wheel.isVisible()),'圆盘在长按前已经显示');
      const x=box.x+box.width/2, y=box.y+box.height/2;
      if (!touch) {
        await page.mouse.move(x,y);
        await page.mouse.down();
        try {
          await page.waitForTimeout(510);
          check(!(await wheel.isVisible()),'鼠标长按误触圆盘');
        } finally { await page.mouse.up(); }
        return;
      }
      // Playwright's touchscreen.tap releases immediately. Keep one touch down
      // through the player's hold threshold, then release it without moving.
      const session=await context.newCDPSession(page);
      try {
        await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
        await page.waitForTimeout(505);
        await wheel.waitFor({state:'visible',timeout:650});
        await settle(page);
        const rect=await wheel.boundingBox();
        check(rect && rect.x>=0 && rect.y>=0 && rect.x+rect.width<=width+1 && rect.y+rect.height<=height+1,
              '圆盘超出触屏可视区');
        await shot('tool-wheel');
      } finally {
        await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await session.detach();
        await page.waitForTimeout(135);
        if (await wheel.isVisible()) await press('Escape');
      }
      check(!(await wheel.isVisible()),'圆盘没有关闭');
    });
    await test('深浅主题往返',async()=>{
      const theme=page.locator('#theme');
      const colours=()=>page.evaluate(()=>[document.body,document.documentElement,document.querySelector('#stage')]
        .map(n=>getComputedStyle(n).backgroundColor+' '+getComputedStyle(n).color).join('/'));
      const before=await colours();
      await activate(theme);
      const after=await colours();
      await shot('theme');
      await activate(theme);
      check(before!==after,'主题切换未改变实际颜色');
      check(await colours()===before,'两次切换后颜色未恢复');
    });
  };
  async function verifyStep(scene,i) {
    const selected=page.locator('#stage button[data-step][aria-pressed=true]');
    check(await selected.count()===1 && Number(await selected.getAttribute('data-step'))===i,'步骤选中态与按钮不符');
    const step=scene.steps?.[i];
    if (!step) return;
    const panel=page.locator('#stage .sheet');
    check(normalize(await panel.locator('p').innerText())===normalize(step.why),'步骤说明与课稿不符');
    if (step.tokens) {
      const tokens=await panel.locator('[data-id]').evaluateAll(els=>els.map(el=>[el.dataset.id,el.textContent]));
      check(JSON.stringify(tokens)===JSON.stringify(step.tokens),'公式内容或数学项顺序错误');
    }
    if (step.hasImage) check(await panel.locator('figure img').isVisible(),'缺少对照插图');
  }
  async function verifyRange(scene,value) {
    const out=normalize(await page.locator('#stage output').innerText());
    check(out.length>0 && !/\bNaN\b/.test(out),'数值读数为空或无效');
    if (scene.type==='curve' && scene.points) {
      const pair=scene.points[value];
      check(pair && out===normalize(scene.x+' = '+pair[0]+' · '+scene.y+' = '+pair[1]),'曲线读数与原始取样不一致');
      const delta=await page.locator('#stage .plot circle').evaluateAll((marks,i)=>{
        const dist=k=>Math.abs(marks[i][k].baseVal.value-marks.at(-1)[k].baseVal.value);
        return dist('cx')+dist('cy');
      },value);
      check(delta<.01,'高亮点没有落在当前观测点');
    }
    if (scene.type==='pendulum' && scene.model==='pendulum-1m-10deg') {
      const points=await page.locator('#stage svg.model image').nth(1).evaluate(el=>{
        const transform=el.ownerSVGElement.getScreenCTM().inverse().multiply(el.getScreenCTM());
        return [112,512].map(y=>{const p=new DOMPoint(400,y).matrixTransform(transform);return [p.x,p.y]});
      });
      const [[x,y],[u,v]]=points;
      check(Math.hypot(x-400,y-112)<.03 && Math.abs(Math.hypot(u-x,v-y)-400)<.03,'支点或摆长漂移');
      const angle=Math.atan2(u-x,v-y)*180/Math.PI;
      // At 10 degrees the leading Fourier term is accurate to much better than 0.1 degree.
      const fraction=value/1000;
      const expected=10*Math.sin(2*Math.PI*fraction);
      const a=Math.PI/18, period=2*Math.PI/Math.sqrt(9.80665)*(1+a*a/16+11*a**4/3072);
      const parsed=/t\s*=\s*([\d.]+)\s*s\s*θ\s*=\s*([−\d.+-]+)/.exec(out);
      check(Math.abs(expected-angle)<.09,'摆角与时间相位不符');
      check(parsed && Math.abs(Number(parsed[1])-period*fraction)<.001 &&
            Math.abs(Number(parsed[2].replace('−','-'))-angle)<.055,'摆角或时间读数与装置不一致');
    }
  }
  async function interact(scene, rec, label) {
    if (['predict','quiz'].includes(scene.type)) {
      const buttons=page.locator('#stage button[data-choice]');
      const count=await buttons.count();
      check(count>=2 && (!scene.options || scene.options.length===count),'选项与脚本不一致');
      const choice=scene.type==='quiz' && Number.isInteger(scene.correct)?scene.correct:0;
      const before=await signature(page);
      await activate(buttons.nth(choice));
      check(await signature(page)!==before,'作答后没有读数、选择或反馈变化');
      check(await buttons.nth(choice).getAttribute('aria-pressed')==='true','选择未写入按钮状态');
      rec.choice=choice;
      if (scene.type==='quiz' && scene.ref) {
        const evidence=scenes.find(s=>s.id===scene.ref && s.chapter===scene.chapter);
        check(evidence,'题目指向不存在的证据幕');
        await activate(page.locator('#stage .feedback button'));
        await sceneReady(page,evidence);
        await activate(page.locator('#back'));
        await sceneReady(page,scene);
        check(await buttons.nth(choice).getAttribute('aria-pressed')==='true','回看证据后答案丢失');
        rec.returnedFromEvidence=true;
      }
    } else if (['steps','compare'].includes(scene.type)) {
      const controls=page.locator('#stage button[data-step]');
      const ids=await controls.evaluateAll(els=>els.map(e=>Number(e.dataset.step)));
      check(ids.length>=2 && (!scene.steps || scene.steps.length===ids.length) && ids.every((id,i)=>id===i),
            '步骤按钮缺失、顺序错误或与课稿不符');
      await verifyStep(scene,0);
      rec.steps=[];
      for (const i of [...ids.slice(1),0]) {
        const before=await signature(page);
        await activate(controls.nth(i));
        check(await signature(page)!==before,'步骤没有变化 '+i);
        await verifyStep(scene,i);
        await inspect(page,0);
        rec.steps.push(i);
        await shot(label+'-step-'+pad(i+1));
      }
    } else if (['curve','pendulum'].includes(scene.type)) {
      const slider=page.locator('#stage input[type=range]:visible').first();
      await slider.waitFor({state:'visible'});
      await slider.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      await settle(page);
      const start=await slider.evaluate(el=>({value:el.valueAsNumber,min:Number(el.min||0),max:Number(el.max||100)}));
      check(start.min<start.max && Number.isFinite(start.value),'滑杆没有有效取值范围');
      await verifyRange(scene,start.value);
      const box=await slider.boundingBox();
      check(box && box.width>10,'滑杆没有可拖动宽度');
      const startU=(start.value-start.min)/(start.max-start.min), endU=startU>.5 ? .12 : .88;
      const x=u=>box.x+8+u*(box.width-16), y=box.y+box.height/2;
      if (touch) await page.touchscreen.tap(x(endU),y);
      else {
        await page.mouse.move(x(startU),y); await page.mouse.down();
        try { await page.mouse.move(x(endU),y,{steps:8}); }
        finally { await page.mouse.up(); }
      }
      await settle(page);
      const current=await slider.evaluate(el=>el.valueAsNumber);
      check(Number.isFinite(current) && current!==start.value,'拖动未改变滑杆');
      await verifyRange(scene,current);
      rec.range={...start,current};
      await shot(label+'-drag');
      await slider.focus();
      await press(current>=(start.max+start.min)/2?'Home':'End');
      const endpoint=await slider.evaluate(el=>el.valueAsNumber);
      check(endpoint!==current && endpoint>=start.min && endpoint<=start.max,'滑杆键盘端点操作失败');
      await verifyRange(scene,endpoint);
      rec.range.endpoint=endpoint;
      if (scene.type==='pendulum') {
        const run=page.locator('#stage .legend button').first();
        await activate(run);
        await page.waitForFunction(old=>Number(document.querySelector('#stage input[type=range]').value)!==old,endpoint,{timeout:1300});
        await activate(run);
        const paused=await slider.inputValue();
        await page.waitForTimeout(120);
        check(await slider.inputValue()===paused,'暂停后摆仍在移动');
        await verifyRange(scene,Number(paused));
        rec.range.paused=Number(paused);
      }
    } else if (scene.type==='return') {
      const verdict=page.locator('#verdict');
      await verdict.waitFor({state:'visible'});
      check(normalize(await verdict.innerText()).length>0,'末幕未显示核对结果');
      if (scene.ref && Number.isInteger(scene.correct)) {
        const prediction=scenes.find(s=>s.id===scene.ref && s.chapter===scene.chapter);
        const answers=await verdict.locator('h2').allTextContents();
        check(answers.length===2 && normalize(answers[0])===normalize(prediction?.options?.[0]) &&
          normalize(answers[1])===normalize(prediction?.options?.[scene.correct]),'最初预测或标准答案回填错误');
      }
      rec.verdict=true;
    } else {
      rec.manualInteraction=true;
    }
    await sceneReady(page,scene);
    await inspect(page,scene.type==='pendulum'?scene.layers||3:0);
  }

  try {
    await page.goto(source,{waitUntil:'load',timeout:12000});
    await page.evaluate(()=>document.fonts.ready.then(()=>true));
    const book=await courseOutline(page);
    report.title=book.title;
    report.teacher=book.teacher;
    scenes=book.chapters.flatMap((c,i)=>c.scenes.map(s=>({...s,chapter:i+1})));
    view.expectedScenes=scenes.length;
    for (let i=0;i<scenes.length;i++) {
      sceneNo=i+1;
      const s=scenes[i], label=pad(sceneNo);
      const rec={number:sceneNo,chapter:s.chapter,id:s.id,type:s.type,title:s.title};
      view.scenes.push(rec);
      const match=await test('幕标题与类型',async()=>{
        await sceneReady(page,s);
        const count=page.locator('#count');
        if (await count.count()) check(normalize(await count.innerText()).replaceAll(' ','')===sceneNo+'/'+scenes.length,'页码与章节顺序不符');
        rec.matched=true;
      });
      if (match) {
        await test('初态排版与图层',async()=>{
          rec.layout=await inspect(page,s.type==='pendulum'?s.layers||3:0);
        });
        await test('初态截图',()=>shot(label));
        if (i===0) await tools();
        await test('交互 '+s.type,()=>interact(s,rec,label));
        if (!rec.steps) await test('操作后截图',()=>shot(label+'-after'));
      } else {
        await test('错误截图',()=>shot(label+'-mismatch'));
      }
      if (i+1<scenes.length) {
        const ok=await test('下一幕',async()=>{
          const next=page.locator('#next');
          check(await next.isEnabled(),'提前到达末幕');
          await activate(next);
        });
        if (!ok) break;
      }
    }
    await test('末幕导航与回退',async()=>{
      check(view.scenes.length===scenes.length && view.scenes.every(s=>s.matched),'未走通全部幕');
      check(await page.locator('#next').isDisabled(),'末幕仍允许向前');
      if (scenes.length>1) {
        await activate(page.locator('#prev'));
        await sceneReady(page,scenes[scenes.length-2]);
        await activate(page.locator('#next'));
        await sceneReady(page,scenes[scenes.length-1]);
      }
    });
  } catch(err) { fail(eventName,err); }
  finally {
    if (view.errors.length) await shot('failure-context').catch(()=>{});
    await context.close();
    view.passed=view.errors.length===0 && view.scenes.length>0;
    console.log(name+'   '+view.scenes.length+'/'+(view.expectedScenes||0)+' 幕，'+view.errors.length+' 项异常');
    for (const e of view.errors.slice(0,6)) console.error('  '+e.scene+' '+e.test+' '+e.message);
    writeReport();
  }
}

(async()=>{
  let browser;
  try {
    const {chromium}=require('playwright');
    browser=await chromium.launch({channel:'chrome',headless:true});
    report.browser=browser.version();
    for (const [i,v] of views.entries()) await runViewport(browser,v,i);
  } catch(err) { report.errors.push({test:'启动或执行 Chrome',message:safe(err)}); }
  finally { if (browser) await browser.close().catch(()=>{}); }
  report.passed=report.viewports.length===views.length && report.errors.length===0 && report.viewports.every(v=>v.passed);
  report.checks=report.viewports.reduce((n,v)=>n+v.checks.length,0);
  writeReport();
  console.log('Chrome '+(report.browser||'不可用')+' · '+report.checks+' 项检查 · '+report.errors.length+' 项异常 · report.json');
  if (!report.passed) {
    if (!report.viewports.length) console.error(report.errors[0]?.message);
    process.exitCode=1;
  }
})().catch(err=>{console.error(safe(err));process.exitCode=2;});
