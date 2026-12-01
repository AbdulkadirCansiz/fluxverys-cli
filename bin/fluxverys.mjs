#!/usr/bin/env node
// Fluxverys CLI — kendi sunucunuzdaki yerel yapay zekâ modelleriyle terminalde kod yazan ajan.
// Bağımlılık yok; Node 18+ yeter.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

const SURUM = '0.1.0';
const AYAR_DIZIN = path.join(os.homedir(), '.fluxverys');
const AYAR_DOSYA = path.join(AYAR_DIZIN, 'ayar.json');
const renk = (k) => (s) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${k}m${s}\x1b[0m` : String(s));
const soluk = renk('2'), kalin = renk('1'), mavi = renk('36'), yesil = renk('32'), kirmizi = renk('31'), sari = renk('33'), mor = renk('35');

/* ---------------- ayarlar ---------------- */
function ayarOku() {
  let a = {}; try { a = JSON.parse(readFileSync(AYAR_DOSYA, 'utf8')); } catch {}
  return {
    adres: process.env.FLUXVERYS_ADRES || a.adres || '',
    anahtar: process.env.FLUXVERYS_ANAHTAR || a.anahtar || '',
    model: process.env.FLUXVERYS_MODEL || a.model || 'fluxverys',
  };
}
function ayarYaz(a) { mkdirSync(AYAR_DIZIN, { recursive: true }); writeFileSync(AYAR_DOSYA, JSON.stringify(a, null, 2), { mode: 0o600 }); }

/* ---------------- argümanlar ---------------- */
const arg = process.argv.slice(2);
const bayrak = (...a) => { const i = arg.findIndex((x) => a.includes(x)); if (i < 0) return false; arg.splice(i, 1); return true; };
const deger = (...a) => { const i = arg.findIndex((x) => a.includes(x)); if (i < 0) return null; const v = arg[i + 1]; arg.splice(i, 2); return v; };
if (bayrak('-v', '--surum', '--version')) { console.log(SURUM); process.exit(0); }
if (bayrak('-h', '--yardim', '--help')) { yardim(); process.exit(0); }
const HEPSINE_EVET = bayrak('-y', '--evet', '--yes');
const TEK = deger('-p', '--sor', '--print');
const MODEL_ARG = deger('-m', '--model');
const KOMUT = arg[0];

function yardim() {
  console.log(`${kalin('Fluxverys CLI')} ${SURUM} — yerel modellerle kod yazan terminal ajanı

Kullanım:
  fluxverys                      Bu klasörde etkileşimli oturum aç
  fluxverys giris                Sunucu adresi ve anahtarı kaydet
  fluxverys -p "görev"           Tek görev yap ve çık (dosya yazma/komut için -y gerekir)
  fluxverys -m fluxverys-derin   Modeli seç

Seçenekler:
  -p, --sor <metin>    Tek seferlik görev
  -m, --model <ad>     fluxverys (otomatik) · fluxverys-hizli · fluxverys-derin · fluxverys-konsey · ya da gerçek model adı
  -y, --evet           Dosya yazma ve komut çalıştırma için izin sorma
  -v, --surum          Sürüm

Oturum içi komutlar: /yardim /model <ad> /modeller /temizle /konsey <soru> /cikis
Ortam değişkenleri: FLUXVERYS_ADRES, FLUXVERYS_ANAHTAR, FLUXVERYS_MODEL`);
}

/* ---------------- giriş ---------------- */
async function soruSor(soru, gizli = false) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (gizli) rl._writeToOutput = (s) => { if (s.includes(soru)) process.stdout.write(s); else process.stdout.write('*'); };
  const c = await new Promise((ok) => rl.question(soru, ok)); rl.close(); if (gizli) process.stdout.write('\n'); return c.trim();
}
if (KOMUT === 'giris' || KOMUT === 'login') {
  const a = ayarOku();
  const adres = (await soruSor(`Sunucu adresi${a.adres ? ` (${a.adres})` : ''}: `)) || a.adres;
  const anahtar = (await soruSor('Anahtar: ', true)) || a.anahtar;
  ayarYaz({ adres: adres.replace(/\/+$/, ''), anahtar, model: a.model });
  try { await modelListesi({ adres: adres.replace(/\/+$/, ''), anahtar }); console.log(yesil('✓ Bağlandı, kaydedildi: ') + AYAR_DOSYA); }
  catch (e) { console.log(kirmizi('✗ Bağlanamadı: ' + e.message)); }
  process.exit(0);
}

const AYAR = ayarOku();
if (MODEL_ARG) AYAR.model = MODEL_ARG;
if (!AYAR.adres) { console.log(sari('Önce sunucuyu tanıtın: ') + kalin('fluxverys giris')); process.exit(1); }

/* ---------------- API ---------------- */
const basliklar = (a = AYAR) => ({ 'content-type': 'application/json', ...(a.anahtar ? { authorization: 'Bearer ' + a.anahtar } : {}) });
async function modelListesi(a = AYAR) {
  const r = await fetch(a.adres + '/v1/models', { headers: basliklar(a), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return (await r.json()).data.map((m) => m.id);
}

/* ---------------- araçlar ---------------- */
const CWD = process.cwd();
const YOK_SAY = new Set(['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', '.venv', 'venv', '.cache', 'coverage']);
const tamYol = (y) => path.resolve(CWD, y || '.');
const kisalt = (s, n = 20000) => (s.length > n ? s.slice(0, n) + `\n…(${s.length - n} karakter kesildi)` : s);
function* yuru(kok, derinlik = 0) {
  if (derinlik > 12) return;
  let ogeler = []; try { ogeler = readdirSync(kok, { withFileTypes: true }); } catch { return; }
  for (const o of ogeler) {
    if (YOK_SAY.has(o.name)) continue;
    const y = path.join(kok, o.name);
    if (o.isDirectory()) yield* yuru(y, derinlik + 1); else if (o.isFile()) yield y;
  }
}
function globRegex(desen) {
  let r = '';
  for (let i = 0; i < desen.length; i++) {
    const c = desen[i];
    if (c === '*') { if (desen[i + 1] === '*') { r += '.*'; i++; if (desen[i + 1] === '/') i++; } else r += '[^/]*'; }
    else if (c === '?') r += '[^/]';
    else if (c === '{') { const j = desen.indexOf('}', i); r += '(' + desen.slice(i + 1, j).split(',').map((x) => x.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|') + ')'; i = j; }
    else r += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + r + '$');
}
const goreli = (y) => path.relative(CWD, y).split(path.sep).join('/');

const ARACLAR = {
  dosya_oku: {
    tanim: 'Bir dosyayı satır numaralarıyla okur. Büyük dosyalarda baslangic/satir_sayisi ile parça oku.',
    param: { yol: ['string', 'Dosya yolu'], baslangic: ['integer', 'Başlangıç satırı (1 tabanlı)', 0], satir_sayisi: ['integer', 'Okunacak satır sayısı', 0] },
    izin: false,
    calis({ yol, baslangic = 1, satir_sayisi = 2000 }) {
      const s = readFileSync(tamYol(yol), 'utf8').split('\n');
      const b = Math.max(1, baslangic || 1); const parca = s.slice(b - 1, b - 1 + (satir_sayisi || 2000));
      return kisalt(parca.map((x, i) => `${String(b + i).padStart(5)}\t${x}`).join('\n')) + (b - 1 + parca.length < s.length ? `\n…(toplam ${s.length} satır)` : '');
    },
  },
  dosya_yaz: {
    tanim: 'Dosyayı verilen içerikle oluşturur ya da tamamen üzerine yazar. Klasörleri kendisi açar.',
    param: { yol: ['string', 'Dosya yolu'], icerik: ['string', 'Dosyanın tam içeriği'] },
    izin: true,
    ozet: (a) => `${a.yol} (${(a.icerik ?? '').split('\n').length} satır)`,
    calis({ yol, icerik }) {
      const y = tamYol(yol); mkdirSync(path.dirname(y), { recursive: true });
      const vardi = existsSync(y); writeFileSync(y, icerik ?? '');
      return `${vardi ? 'Güncellendi' : 'Oluşturuldu'}: ${goreli(y)}`;
    },
  },
  dosya_duzenle: {
    tanim: 'Dosyada "eski" metni "yeni" ile değiştirir. "eski" dosyada birebir ve tek kez geçmeli (hepsi=true ise her yerde).',
    param: { yol: ['string', 'Dosya yolu'], eski: ['string', 'Değişecek metin, birebir'], yeni: ['string', 'Yerine gelecek metin'], hepsi: ['boolean', 'Tüm geçişleri değiştir', 0] },
    izin: true,
    ozet: (a) => `${a.yol}\n${kirmizi('- ' + String(a.eski ?? '').split('\n').slice(0, 6).join('\n- '))}\n${yesil('+ ' + String(a.yeni ?? '').split('\n').slice(0, 6).join('\n+ '))}`,
    calis({ yol, eski, yeni, hepsi }) {
      const y = tamYol(yol); const s = readFileSync(y, 'utf8');
      const adet = s.split(eski).length - 1;
      if (!eski || adet === 0) throw new Error('Eski metin dosyada bulunamadı. Önce dosyayı okuyup birebir kopyalayın.');
      if (adet > 1 && !hepsi) throw new Error(`Eski metin ${adet} kez geçiyor; daha uzun/benzersiz bir parça verin ya da hepsi=true kullanın.`);
      writeFileSync(y, hepsi ? s.split(eski).join(yeni) : s.replace(eski, () => yeni));
      return `Düzenlendi: ${goreli(y)} (${hepsi ? adet : 1} yer)`;
    },
  },
  listele: {
    tanim: 'Dosya adlarını glob deseniyle bulur (ör. "**/*.ts", "src/*.py"). node_modules ve .git atlanır.',
    param: { desen: ['string', 'Glob deseni'], klasor: ['string', 'Aranacak klasör', 0] },
    izin: false,
    calis({ desen = '**/*', klasor = '.' }) {
      const kok = tamYol(klasor); const rx = globRegex(desen); const l = [];
      for (const y of yuru(kok)) { const g = path.relative(kok, y).split(path.sep).join('/'); if (rx.test(g) || rx.test(path.basename(y))) { l.push(goreli(y)); if (l.length >= 400) break; } }
      return l.length ? l.join('\n') + (l.length >= 400 ? '\n…(400 sonuçta kesildi)' : '') : 'Eşleşen dosya yok.';
    },
  },
  ara: {
    tanim: 'Dosya içeriklerinde düzenli ifade (regex) arar; dosya:satır: metin döner.',
    param: { desen: ['string', 'Aranacak regex'], klasor: ['string', 'Klasör', 0], dosya_deseni: ['string', 'Yalnız bu glob desenindeki dosyalar (ör. "*.js")', 0], buyuk_kucuk: ['boolean', 'Büyük/küçük harf duyarsız', 0] },
    izin: false,
    calis({ desen, klasor = '.', dosya_deseni, buyuk_kucuk }) {
      const rx = new RegExp(desen, buyuk_kucuk ? 'i' : ''); const dr = dosya_deseni ? globRegex(dosya_deseni) : null; const l = [];
      for (const y of yuru(tamYol(klasor))) {
        if (dr && !dr.test(path.basename(y)) && !dr.test(goreli(y))) continue;
        let st; try { st = statSync(y); } catch { continue; } if (st.size > 2e6) continue;
        let s; try { s = readFileSync(y, 'utf8'); } catch { continue; } if (s.includes('\0')) continue;
        s.split('\n').forEach((x, i) => { if (l.length < 300 && rx.test(x)) l.push(`${goreli(y)}:${i + 1}: ${x.trim().slice(0, 240)}`); });
        if (l.length >= 300) break;
      }
      return l.length ? l.join('\n') : 'Eşleşme yok.';
    },
  },
  komut: {
    tanim: `Kabukta komut çalıştırır (${process.platform === 'win32' ? 'PowerShell' : 'bash'}) ve çıktısını döner. Test, derleme, git, paket kurma için kullan. Etkileşimli komut çalıştırma.`,
    param: { komut: ['string', 'Çalıştırılacak komut'], zaman_asimi_sn: ['integer', 'Zaman aşımı (sn), varsayılan 120', 0] },
    izin: true,
    ozet: (a) => a.komut,
    calis({ komut, zaman_asimi_sn = 120 }) {
      return new Promise((ok) => {
        const [k, a] = process.platform === 'win32' ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', komut]] : ['bash', ['-lc', komut]];
        const p = spawn(k, a, { cwd: CWD, env: process.env });
        let cikti = ''; const ekle = (d) => { cikti += d; if (cikti.length > 200000) cikti = cikti.slice(-200000); };
        p.stdout.on('data', ekle); p.stderr.on('data', ekle);
        const z = setTimeout(() => { p.kill('SIGKILL'); cikti += `\n(zaman aşımı: ${zaman_asimi_sn} sn)`; }, (zaman_asimi_sn || 120) * 1000);
        p.on('close', (kod) => { clearTimeout(z); ok(kisalt(`çıkış kodu ${kod}\n${cikti}`, 30000)); });
        p.on('error', (e) => { clearTimeout(z); ok('Çalıştırılamadı: ' + e.message); });
      });
    },
  },
};
const ARAC_TANIM = Object.entries(ARACLAR).map(([ad, a]) => ({
  type: 'function',
  function: {
    name: ad, description: a.tanim,
    parameters: { type: 'object', properties: Object.fromEntries(Object.entries(a.param).map(([k, [t, d]]) => [k, { type: t, description: d }])), required: Object.entries(a.param).filter(([, v]) => v[2] !== 0).map(([k]) => k) },
  },
}));

/* ---------------- sistem talimatı ---------------- */
function projeNotu() {
  for (const ad of ['FLUXVERYS.md', 'CLAUDE.md', 'AGENTS.md']) {
    const y = path.join(CWD, ad); if (existsSync(y)) try { return `\n\n# Proje talimatı (${ad})\n` + kisalt(readFileSync(y, 'utf8'), 12000); } catch {}
  }
  return '';
}
function gitDurumu() {
  try { if (!existsSync(path.join(CWD, '.git'))) return ''; const h = readFileSync(path.join(CWD, '.git/HEAD'), 'utf8').trim(); return `\nGit dalı: ${h.replace('ref: refs/heads/', '')}`; } catch { return ''; }
}
const SISTEM = `Sen Fluxverys'sin: kullanıcının bilgisayarında, terminalde çalışan bir yazılım geliştirme ajanısın. Kullanıcıyla Türkçe konuş.
Görevleri araçlarla kendin yaparsın: dosya okur, yazar, düzenler, arar ve komut çalıştırırsın.
Kurallar:
- Bir dosyayı düzenlemeden önce mutlaka oku. Küçük değişiklik için dosya_duzenle, yeni dosya ya da tamamen yeniden yazım için dosya_yaz kullan.
- Kodu tahmin etme; listele/ara ile bul, oku, sonra değiştir.
- Değişiklikten sonra mümkünse testi/derlemeyi komut ile çalıştırıp doğrula. Hata varsa düzelt.
- İş bitince ne yaptığını kısa ve net özetle. Yapmadığın şeyi yaptım deme.
- Kısa cevap ver; gereksiz açıklama yapma. Kod bloklarını yalnız gerektiğinde göster.
Çalışma klasörü: ${CWD}
İşletim sistemi: ${process.platform} (${os.release()})${gitDurumu()}
Bugün: ${new Date().toISOString().slice(0, 10)}${projeNotu()}`;

/* ---------------- model çağrısı (akışlı) ---------------- */
function bekleyici(metin) {
  if (!process.stdout.isTTY) return { dur() {} };
  const k = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']; let i = 0; const bas = Date.now();
  const t = setInterval(() => process.stdout.write(`\r${mor(k[i++ % k.length])} ${soluk(metin + ' ' + Math.round((Date.now() - bas) / 1000) + ' sn')}   `), 100);
  return { dur() { clearInterval(t); process.stdout.write('\r\x1b[2K'); } };
}
let iptal = null;
async function modelCagir(mesajlar, araclarla = true) {
  const kontrol = new AbortController(); iptal = kontrol;
  const govde = { model: AYAR.model, messages: mesajlar, stream: true, max_tokens: 8192, temperature: 0.3 };
  if (araclarla && AYAR.model !== 'fluxverys-konsey') { govde.tools = ARAC_TANIM; govde.tool_choice = 'auto'; }
  const b = bekleyici(AYAR.model === 'fluxverys-konsey' ? 'Konsey toplanıyor (birkaç model sırayla, birkaç dakika)' : 'Düşünüyor');
  let r;
  try { r = await fetch(AYAR.adres + '/v1/chat/completions', { method: 'POST', headers: basliklar(), body: JSON.stringify(govde), signal: kontrol.signal }); }
  catch (e) { b.dur(); throw e; }
  if (!r.ok) { b.dur(); throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`); }
  let metin = '', durdu = false; const cagrilar = [];
  const dec = new TextDecoder(); let tampon = '';
  for await (const parca of r.body) {
    tampon += dec.decode(parca, { stream: true });
    let i;
    while ((i = tampon.indexOf('\n')) >= 0) {
      const satir = tampon.slice(0, i).trim(); tampon = tampon.slice(i + 1);
      if (!satir.startsWith('data:')) continue;
      const v = satir.slice(5).trim(); if (v === '[DONE]') continue;
      let j; try { j = JSON.parse(v); } catch { continue; }
      if (j.error) { b.dur(); throw new Error(j.error.message || JSON.stringify(j.error)); }
      const d = j.choices?.[0]?.delta ?? {};
      if (d.content) { if (!durdu) { b.dur(); durdu = true; } metin += d.content; process.stdout.write(d.content); }
      for (const tc of d.tool_calls ?? []) {
        const c = (cagrilar[tc.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
        if (tc.id) c.id = tc.id; if (tc.function?.name) c.function.name += tc.function.name; if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
      }
    }
  }
  if (!durdu) b.dur(); if (metin && !metin.endsWith('\n')) process.stdout.write('\n');
  iptal = null;
  // bazı modeller araç çağrısını metin olarak yazar: <tool_call>{...}</tool_call>
  if (!cagrilar.length && /<tool_call>/.test(metin)) {
    for (const m of metin.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g)) {
      try { const o = JSON.parse(m[1]); cagrilar.push({ id: 'c' + Math.random().toString(36).slice(2, 9), type: 'function', function: { name: o.name, arguments: JSON.stringify(o.arguments ?? o.parameters ?? {}) } }); } catch {}
    }
  }
  cagrilar.forEach((c, i) => { if (!c.id) c.id = 'c' + i + Date.now().toString(36); });
  return { metin, cagrilar: cagrilar.filter(Boolean) };
}

/* ---------------- izin ---------------- */
let hepsineIzin = HEPSINE_EVET;
async function izinAl(ad, ozet) {
  if (hepsineIzin) return true;
  if (!process.stdin.isTTY) { console.log(sari(`  (izin gerekiyor; -y ile çalıştırın) ${ad}`)); return false; }
  console.log(sari(`\n  ${ad === 'komut' ? 'Komut çalıştırılsın mı?' : 'Dosya değişsin mi?'}`) + `\n  ${ozet.split('\n').join('\n  ')}`);
  const soru = soluk('  [e]vet / [h]ayır / [t]ümüne evet: ');
  const c = (rl ? await satirOku(soru) : await soruSor(soru)).trim().toLowerCase();
  if (c.startsWith('t')) { hepsineIzin = true; return true; }
  return c.startsWith('e') || c === 'y';
}

/* ---------------- ajan döngüsü ---------------- */
let mesajlar = [{ role: 'system', content: SISTEM }];
function bagamSigdir() {
  // çok uzayınca eski araç çıktılarını kısalt
  let toplam = mesajlar.reduce((t, m) => t + (typeof m.content === 'string' ? m.content.length : 0), 0);
  for (const m of mesajlar) {
    if (toplam < 90000) break;
    if (m.role === 'tool' && m.content.length > 600) { toplam -= m.content.length - 300; m.content = m.content.slice(0, 300) + '\n…(eski çıktı kısaltıldı)'; }
  }
}
async function gorev(istek) {
  mesajlar.push({ role: 'user', content: istek });
  for (let tur = 0; tur < 60; tur++) {
    bagamSigdir();
    const { metin, cagrilar } = await modelCagir(mesajlar);
    const temizMetin = metin.replace(/<tool_call>[\s\S]*?<\/tool_call>/g, '').trim();
    mesajlar.push(cagrilar.length ? { role: 'assistant', content: temizMetin, tool_calls: cagrilar } : { role: 'assistant', content: temizMetin });
    if (!cagrilar.length) return;
    for (const c of cagrilar) {
      const arac = ARACLAR[c.function.name]; let a = {};
      try { a = JSON.parse(c.function.arguments || '{}'); } catch {}
      const kisa = Object.entries(a).filter(([k]) => !['icerik', 'eski', 'yeni'].includes(k)).map(([, v]) => String(v)).join(' ').slice(0, 110);
      process.stdout.write(mavi(`● ${c.function.name}`) + soluk(` ${kisa}\n`));
      let sonuc;
      if (!arac) sonuc = 'Böyle bir araç yok: ' + c.function.name;
      else if (arac.izin && !(await izinAl(c.function.name, arac.ozet ? arac.ozet(a) : kisa))) sonuc = 'Kullanıcı izin vermedi. Başka yol öner ya da ne yapmak istediğini sor.';
      else { try { sonuc = String(await arac.calis(a)); } catch (e) { sonuc = 'HATA: ' + e.message; } }
      const ilk = sonuc.split('\n').slice(0, 3).join(' ⏎ ');
      process.stdout.write(soluk(`  ⎿ ${ilk.slice(0, 160)}${sonuc.length > 160 ? '…' : ''}\n`));
      mesajlar.push({ role: 'tool', tool_call_id: c.id, name: c.function.name, content: sonuc });
    }
  }
  console.log(sari('(60 adım sınırına ulaşıldı; devam için yazın)'));
}

/* ---------------- etkileşimli oturum ---------------- */
let rl = null;
function satirOku(soru) { return new Promise((ok) => rl.question(soru, ok)); }

if (TEK) {
  try { await gorev(TEK); process.exit(0); } catch (e) { console.error(kirmizi('Hata: ' + e.message)); process.exit(1); }
}

rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 200 });
rl.on('SIGINT', () => { if (iptal) { iptal.abort(); console.log(sari('\n(durduruldu)')); } else { console.log(''); process.exit(0); } });
console.log(`${mor('◆')} ${kalin('Fluxverys')} ${soluk(SURUM)}  ${soluk('model:')} ${AYAR.model}  ${soluk('klasör:')} ${CWD}`);
console.log(soluk('  Görevi yazın. /yardim komutlar · Ctrl+C durdur · /cikis çık. Çok satır için satır sonuna \\ koyun.\n'));
try { await modelListesi(); } catch (e) { console.log(kirmizi('  Sunucuya ulaşılamadı: ' + e.message) + soluk('\n  Adres/anahtar: fluxverys giris\n')); }

for (;;) {
  let girdi = await satirOku(kalin('› '));
  while (girdi.endsWith('\\')) girdi = girdi.slice(0, -1) + '\n' + (await satirOku(soluk('… ')));
  girdi = girdi.trim(); if (!girdi) continue;
  if (girdi.startsWith('/')) {
    const [k, ...r] = girdi.slice(1).split(' '); const v = r.join(' ').trim();
    if (['cikis', 'çıkış', 'exit', 'q'].includes(k)) break;
    else if (k === 'yardim' || k === 'help') yardim();
    else if (k === 'temizle' || k === 'clear') { mesajlar = [{ role: 'system', content: SISTEM }]; console.log(soluk('Konuşma sıfırlandı.')); }
    else if (k === 'model') { if (v) { AYAR.model = v; console.log(soluk('Model: ') + v); } else console.log(AYAR.model); }
    else if (k === 'modeller') { try { console.log((await modelListesi()).map((m) => (m === AYAR.model ? yesil('● ') : '  ') + m).join('\n')); } catch (e) { console.log(kirmizi(e.message)); } }
    else if (k === 'konsey') {
      if (!v) { console.log(soluk('Kullanım: /konsey <soru>')); continue; }
      const eski = AYAR.model; AYAR.model = 'fluxverys-konsey';
      try { const { metin } = await modelCagir([{ role: 'system', content: SISTEM }, ...mesajlar.slice(1).filter((m) => m.role !== 'tool' && !m.tool_calls), { role: 'user', content: v }], false); mesajlar.push({ role: 'user', content: v }, { role: 'assistant', content: metin }); }
      catch (e) { console.log(kirmizi('Hata: ' + e.message)); }
      AYAR.model = eski;
    }
    else console.log(soluk('Bilinmeyen komut. /yardim'));
    continue;
  }
  try { await gorev(girdi); } catch (e) { if (e.name === 'AbortError') { mesajlar.push({ role: 'assistant', content: '(kullanıcı durdurdu)' }); } else console.log(kirmizi('Hata: ' + e.message)); }
  console.log('');
}
rl.close(); process.exit(0);
