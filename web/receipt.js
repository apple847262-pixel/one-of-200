// A self-contained, client-side print of one performance. No external font or image.
const W = 1000, X = 62, R = W - X, INNER = R - X;
const INK = '#201e19', RED = '#c8381e', MID = '#615d52', FAINT = '#cfc9ba', PAPER = '#f6f2e7';
const sans = 'Arial, Helvetica, sans-serif';
const serif = 'Georgia, "Times New Roman", serif';
const mono = 'Consolas, "Courier New", monospace';
const stops = {
  eos: 'END OF SEQUENCE', limit: 'STEP LIMIT REACHED', stopped: 'STOPPED BY USER',
  error: 'INTERRUPTED BY ERROR', repetition: 'REPETITION DETECTED'
};
const pad = n => String(n).padStart(3, '0');
const segmenter = typeof Intl.Segmenter === 'function' && new Intl.Segmenter('und', { granularity: 'grapheme' });
function glyphs(text) {
  return segmenter ? Array.from(segmenter.segment(text), p => p.segment) : Array.from(text);
}

// Keep user-entered whitespace and line breaks. Prefer breaking at a word boundary.
function layout(c, raw, font, width, maxLines) {
  c.font = font;
  const chars = glyphs(raw.slice(0, 8192).replace(/\r\n?/g, '\n').replace(/\t/g, '    '));
  const lines = [];
  let start = 0;
  while (start < chars.length && lines.length < maxLines) {
    let end = start, space = -1, line = '';
    while (end < chars.length && chars[end] !== '\n') {
      const next = line + chars[end];
      if (line && c.measureText(next).width > width) break;
      if (chars[end] === ' ') space = end;
      line = next;
      end++;
    }
    const punctuation = /^[”’.,!?;:)。，！？、；：）」』】]$/u.test(chars[end] || '');
    if (end < chars.length && chars[end] !== '\n' && space > start &&
        /[a-zA-Z0-9]/.test(chars[end - 1]) && (/[a-zA-Z0-9]/.test(chars[end]) || punctuation)) {
      end = space + 1;
    } else if (end - start > 1 && punctuation) {
      end--;
    }
    lines.push(chars.slice(start, end).join(''));
    start = end + (chars[end] === '\n' ? 1 : 0);
  }
  const clipped = start < chars.length || raw.length > 8192;
  if (clipped && lines.length) {
    const last = glyphs(lines.pop());
    while (last.length && c.measureText(last.join('') + '…').width > width) last.pop();
    lines.push(last.join('') + '…');
  }
  return { lines, clipped };
}

function drawTools(c) {
  function type(text, x, y, font, ink = INK, align = 'left', max = INNER) {
    c.font = font;
    c.fillStyle = ink;
    c.textAlign = align;
    c.fillText(String(text), x, y, max);
  }
  function rule(y, weight = 1.4, ink = INK, left = X, right = R) {
    c.fillStyle = ink;
    c.fillRect(left, y, right - left, weight);
  }
  function disc(x, y, radius, ink) {
    c.fillStyle = ink;
    c.beginPath();
    c.arc(x, y, radius, 0, 2 * Math.PI);
    c.fill();
  }
  return { type, rule, disc };
}

function trace(c, y, frames, tokens) {
  const { type, rule, disc } = drawTools(c);
  const n = frames.length, left = X + 64, right = R - 25, height = 236;
  const cx = i => n === 1 ? (left + right) / 2 : left + i * (right - left) / Math.max(1, n - 1);
  const cy = id => y + height * id / 199;
  const small = '20px ' + mono;
  type('TOKEN TRACE', X, y - 36, 'bold 21px ' + mono);
  c.font = '19px ' + sans;
  const legend = 'Alternatives sized by probability';
  const dot = R - c.measureText(legend).width - 16;
  disc(dot - 125, y - 43, 6, RED);
  type('Selected', dot - 109, y - 36, c.font, RED);
  disc(dot, y - 43, 3.5, INK);
  type(legend, dot + 16, y - 36, c.font, MID);
  for (const id of [0, 49, 99, 149, 199]) {
    type(pad(id + 1), X, cy(id) + 7, small, MID);
    rule(cy(id), 1.3, FAINT, left - 12, R);
  }
  if (!n) {
    type('NO DECISIONS', (X + R) / 2, y + 89, small, MID, 'center');
    return;
  }
  const ticks = Math.min(n, 9);
  for (let j = 0; j < ticks; j++) {
    const i = Math.round((n - 1) * j / Math.max(1, ticks - 1));
    const x = cx(i);
    c.fillStyle = FAINT;
    c.fillRect(x, y - 8, 1, height + 16);
    const t = tokens[frames[i].index];
    const token = t === ' ' ? '␣' : t === '\n' ? '↵' : t === '<EOS>' ? 'EOS' : t;
    const label = n <= 9 && token ? token : '#' + pad(i + 1);
    type(label, x, y + height + 38, small, MID, 'center', 79);
  }
  // Only positive probabilities are plotted. A square-root radius encodes p by area.
  frames.forEach(({ index, probs }, i) => {
    const x = cx(i);
    for (let id = 0; id < 200; id++) {
      const p = probs?.[id];
      if (id === index || !(p > 0)) continue;
      disc(x, cy(id), Math.sqrt(Math.min(1, p)) * 15, INK);
    }
  });
  c.beginPath();
  frames.forEach(({ index }, i) => {
    if (i === 0) c.moveTo(cx(i), cy(index));
    else c.lineTo(cx(i), cy(index));
  });
  c.lineWidth = n <= 100 ? 2.4 : 1.3;
  c.lineJoin = 'round';
  c.strokeStyle = RED;
  c.stroke();
  const radius = Math.max(2.4, Math.min(7.5, 340 / n));
  frames.forEach(({ index }, i) => disc(cx(i), cy(index), radius, RED));
}

function chineseReceipt({ prompt, text, frames, tokens, reason }) {
  const canvas = document.createElement('canvas');
  const c = canvas.getContext('2d');
  if (!c) throw new Error('浏览器不支持绘制维修单。');
  const face = 'Arial, "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
  const regular = size => size + 'px ' + face;
  const bold = size => 'bold ' + regular(size);
  const num = size => size + 'px ' + mono;
  const qfont = regular(31);
  const empty = !text.trim();
  const size = empty ? 40 : text.length > 100 ? 44 : text.length > 38 ? 58 : 73;
  const afont = empty ? bold(size) : 'italic bold ' + size + 'px ' + serif;
  const q = layout(c, prompt || '未填写', qfont, INNER - 8, 4);
  const a = layout(c, empty ? (text.length ? '只选了空白字符' : '没有拼出文字') : text,
                   afont, INNER - 22, 12);
  const n = frames.length;
  const values = frames.map(f => f.usage);
  const fmt = n => n.toLocaleString('en-US');
  const sum = nums => nums.every(Number.isFinite) ? fmt(nums.reduce((a,b)=>a+b,0)) : '—';
  // Preserve both ends of a long bill and account for every hidden row once.
  const rows = n > 12 ? [0,1,2,3,4,-1,n-5,n-4,n-3,n-2,n-1] : frames.map((_,i)=>i);
  const lead = Math.ceil(size * 1.27);
  const answerY = 392 + 43 * q.lines.length;
  const tableY = answerY + lead * a.lines.length + 57;
  const totalY = tableY + 86 + 39 * rows.length;
  const H = totalY + 315;
  const scale = Math.min(2, Math.sqrt(12e6 / (W * H)));
  canvas.width = Math.ceil(W * scale);
  canvas.height = Math.ceil(H * scale);
  c.scale(scale,scale);
  const {type, rule, disc} = drawTools(c);
  const dash = y => {
    for (let x=X;x<R;x+=17) rule(y,1.6,MID,x,Math.min(R,x+10));
  };
  c.fillStyle=PAPER;
  c.fillRect(0,0,W+1,H+1);
  rule(39,6);
  for (let i=0;i<9;i++){
    const x=X+5+i%3*12, y=79+Math.floor(i/3)*12;
    if (i===2) disc(x,y,5,RED);
    else {c.fillStyle=INK;c.fillRect(x-4,y-4,8,8);}
  }
  type('赤石科技   /   大模型复健中心',X+51,100,bold(25));
  type('ONE OF 200    /    维修联',R,99,bold(21),MID,'right');
  type('语言能力返厂维修单',X-4,202,bold(70),INK,'left',640);
  type('送修机型',X,257,regular(23),MID);
  type('Gemini Decision 2',X+118,258,'bold '+num(27));
  type('故障描述',X,299,regular(23),MID);
  type('只会做选择题。已加装循环，接回聊天。',X+118,299,regular(24),INK,'left',526);
  const stop = {eos:'自选结束符',limit:'已达步数上限',stopped:'手动停机',error:'运行中断',repetition:'复读保护'};
  const status = Object.hasOwn(stop,reason) ? stop[reason] : '运行快照';
  c.save();
  c.translate(R-99,218);
  c.rotate(-0.125);
  c.strokeStyle = RED;
  c.lineWidth=4;
  c.strokeRect(-92,-60,184,120);
  c.lineWidth=1.6;
  c.strokeRect(-86,-54,172,108);
  type(reason==='eos'?'已交卷':'已停机',0,-2,bold(43),RED,'center',154);
  rule(10,1.6,RED,-73,73);
  type(status,0,40,bold(22),RED,'center',150);
  c.restore();
  rule(332,2.6);
  type(q.clipped ? '送修要求   /   节选' : '送修要求',X,373,bold(22),MID);
  q.lines.forEach((s,i)=>type(s,X,420+i*43,qfont));
  type(a.clipped ? '拼装结果   /   节选' : '拼装结果',X,answerY+20,bold(22),RED);
  const chars=Array.from(text).length;
  type(fmt(chars)+' 个字符（含空白）',R,answerY+20,regular(20),MID,'right');
  a.lines.forEach((s,i)=>type(s,X+4,answerY+13+(i+1)*lead,afont,empty?MID:INK,'left',INNER-18));
  rule(tableY,2.6);
  const columns=[X,X+111,X+456,X+653,R];
  ['工序','所选零件','选中概率','耗时 / ms','输入 / token'].forEach((s,i)=>{
    type(s,columns[i],tableY+36,bold(22),MID,i<2?'left':'right');
  });
  dash(tableY+54);
  rows.forEach((i,row)=>{
    const y=tableY+88+39*row;
    if(i<0){
      type('中间 '+(n-10)+' 步合并列示',X,y,regular(22),MID);
      type(sum(frames.slice(5,-5).map(f=>f.ms)),columns[3],y,num(23),MID,'right',140);
      type(sum(values.slice(5,-5)),R,y,num(23),MID,'right',172);
      return;
    }
    const f=frames[i], piece=tokens[f.index], p=f.probs?.[f.index];
    const label=piece===' '?'空格':piece==='\n'?'换行':piece==='<EOS>'?'结束符':piece;
    const ink=piece==='<EOS>'?RED:INK;
    type(pad(i+1),X,y,num(23),MID);
    type(label ?? '—',columns[1],y,piece===label?'bold '+num(27):bold(22),ink,'left',190);
    type(Number.isFinite(p)?(p*100).toFixed(2)+'%':'—',columns[2],y,num(24),ink,'right');
    type(Number.isFinite(f.ms)?fmt(f.ms):'—',columns[3],y,num(24),ink,'right',140);
    type(Number.isFinite(f.usage)?fmt(f.usage):'—',R,y,num(24),ink,'right',172);
  });
  rule(totalY,2.6);
  const totals=[[X,'共做选择题',fmt(n)],[X+260,'累计输入 token',sum(values)],[X+625,'模型生成 token','0']];
  totals.forEach(([x,title,value],i)=>{
    type(title,x,totalY+44,bold(22),i===2?RED:MID);
    type(value,x-2,totalY+111,'bold '+num(58),i===2?RED:INK,'left',i===1?335:235);
  });
  dash(totalY+141);
  type('财务批注',X,totalY+193,bold(24),RED);
  type(!chars?'没有输出这件事，账实相符。':empty?'只按了空白键。请把空白原件贴在背面。':
    '系统说它一句没写。那上面这些字谁打的？',X+125,totalY+193,bold(29),INK,'left',INNER-125);
  type('本单仅记接口用量，不作报销凭证。',X,totalY+248,regular(20),MID);
  type('非官方整活    /    CS-200',R,totalY+248,regular(20),MID,'right');
  rule(H-34,6);
  return canvas;
}

export function renderReceipt({ prompt = '', text = '', frames = [], tokens = [], reason = '', lang = 'en' } = {}) {
  if (document.documentElement?.lang?.startsWith('zh'))
    return chineseReceipt({prompt,text,frames,tokens,reason});
  const canvas = document.createElement('canvas');
  const c = canvas.getContext('2d');
  if (!c) throw new Error('This browser cannot render the receipt.');
  const qfont = '33px ' + sans;
  const size = text.length > 140 ? 42 : text.length > 55 ? 52 : text.length > 25 ? 61 : 72;
  const afont = 'bold ' + size + 'px ' + serif;
  const empty = !text.trim();
  const q = layout(c, prompt || '—', qfont, INNER, 4);
  const a = layout(c, empty ? (text.length ? 'Whitespace only' : 'No text') : text, afont, INNER - 12, 12);
  const aLabel = 392 + 47 * q.lines.length;
  const lead = Math.ceil(size * 1.35);
  const separator = aLabel + 43 + a.lines.length * lead;
  const plotY = separator + 109, statsY = plotY + 342, H = statsY + 225;
  // A 2x print stays legible when cropped. Cap the total backing pixels for mobile.
  const scale = Math.min(2, Math.sqrt(12e6 / (W * H)));
  canvas.width = Math.ceil(W * scale);
  canvas.height = Math.ceil(H * scale);
  c.scale(scale, scale);
  const { type, rule, disc } = drawTools(c);
  c.fillStyle = PAPER;
  c.fillRect(0, 0, W + 1, H + 1);
  const tag = 'bold 21px ' + mono;
  const locale = lang === 'zh' ? 'ZH' : 'EN';
  rule(42, 6);
  disc(X + 7, 79, 7, RED);
  type('GEMINI DECISION 2', X + 26, 86, tag);
  type('PERFORMANCE RECEIPT    /    ' + locale, R, 86, tag, INK, 'right');
  type('ONE OF 200', X - 4, 196, '900 92px ' + sans, INK, 'left', 502);
  type('WRITING BY SELECTION', X + 1, 248, 'bold 32px ' + mono, RED);
  // A 20 × 10 type case. Black marks used IDs, vermilion marks the final ID.
  const used = new Set(frames.map(f => f.index));
  const last = frames[frames.length - 1]?.index;
  for (let id = 0; id < 200; id++) {
    const side = id === last ? 13 : used.has(id) ? 11 : 6;
    const x = R - 7 - (19 - id % 20) * 17;
    const y = 119 + Math.floor(id / 20) * 14.4;
    c.fillStyle = id === last ? RED : used.has(id) ? INK : '#b8b3a6';
    c.fillRect(x - side / 2, y - side / 2, side, side);
  }
  rule(286, 2.6);
  type(q.clipped ? 'PROMPT  /  EXCERPT' : 'PROMPT', X, 331, tag, MID);
  q.lines.forEach((s, i) => type(s, X, 385 + 47 * i, qfont));
  type(a.clipped ? 'OUTPUT  /  EXCERPT' : 'OUTPUT', X, aLabel, tag, RED);
  a.lines.forEach((s, i) => type(s, X, aLabel + 9 + (i + 1) * lead, afont, empty ? MID : INK));
  rule(separator, 2.6);
  trace(c, plotY, frames, tokens);

  rule(statsY - 27, 2.6);
  const countKnown = frames.every(f => Number.isFinite(f.usage) && f.usage >= 0);
  const inputs = countKnown ? frames.reduce((sum, f) => sum + f.usage, 0).toLocaleString('en-US') : '—';
  const figures = [
    [X, 'DECISIONS', String(frames.length), INK],
    [X + 246, 'INPUT TOKENS', inputs, INK],
    [X + 607, 'GENERATED TOKENS', '0', RED]
  ];
  for (const [x, title, value, color] of figures) {
    type(title, x, statsY + 21, tag, color);
    type(value, x - 2, statsY + 87, 'bold 59px ' + mono, color, 'left', x === X + 246 ? 323 : 225);
  }
  for (let x = X; x < R; x += 16) rule(statsY + 117, 2, MID, x, Math.min(x + 9, R));
  const status = Object.hasOwn(stops, reason) ? stops[reason] : 'SNAPSHOT';
  type(status, X, statsY + 167, tag, RED);
  type('VOCABULARY USED    ' + pad(used.size) + ' / 200', R, statsY + 167, tag, INK, 'right');
  rule(H - 32, 6);
  return canvas;
}

export async function saveReceipt(data) {
  const canvas = renderReceipt(data);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not export the receipt as a PNG.');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'one-of-200-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png';
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
