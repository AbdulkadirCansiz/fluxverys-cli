#!/usr/bin/env node
// Fluxverys CLI — kendi sunucunuzdaki yerel yapay zekâ modelleriyle terminalde kod yazan ajan.
// Komutlar ve bayraklar Claude Code CLI ile aynı mantıkta. Bağımlılık yok; Node 18+ yeter.
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, rmSync, appendFileSync } from 'node:fs';
import { spawn, execSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import crypto from 'node:crypto';

const SURUM = '0.5.3';
let BAGLAM = 32768, CIKTI_SINIRI = 32768;
const DUSUNME_BUTCESI = 6000;   // token; aşılırsa düşünmeden yeniden dener
const TUR_CIKTI = 24576;         // tek adımda en fazla çıktı (düşünme dahil)
const KOK_DIZIN = path.join(os.homedir(), '.fluxverys');
const AYAR_DOSYA = path.join(KOK_DIZIN, 'ayar.json');
const KULLANIM_DOSYA = path.join(KOK_DIZIN, 'kullanim.json');
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const renk = (k) => (s) => (tty ? `\x1b[${k}m${s}\x1b[0m` : String(s));
const soluk = renk('2'), kalin = renk('1'), mavi = renk('36'), yesil = renk('32'), kirmizi = renk('31'), sari = renk('33'), mor = renk('35');

/* ================= ayarlar ================= */
function ayarOku() {
  let a = {}; try { a = JSON.parse(readFileSync(AYAR_DOSYA, 'utf8')); } catch {}
  return { adres: process.env.FLUXVERYS_ADRES || a.adres || '', anahtar: process.env.FLUXVERYS_ANAHTAR || a.anahtar || '', ...a.ek };
}
function ayarYaz(guncel) {
  mkdirSync(KOK_DIZIN, { recursive: true });
  let a = {}; try { a = JSON.parse(readFileSync(AYAR_DOSYA, 'utf8')); } catch {}
  writeFileSync(AYAR_DOSYA, JSON.stringify({ ...a, ...guncel }, null, 2), { mode: 0o600 });
}
const AYAR = ayarOku();
let OTURUM = null;
const MOD_AD = { default: 'varsayılan (her değişiklikte sor)', acceptEdits: 'düzenlemeleri kabul et', plan: 'plan modu (yalnız okuma)', bypassPermissions: 'izinleri atla' };
const MOD_SIRA = ['default', 'acceptEdits', 'plan'];

/* ================= argümanlar (claude ile aynı) ================= */
const ham = process.argv.slice(2);
const SEC = { print: false, cont: false, resume: null, skip: false, mode: 'default', format: 'text', maxTurns: 80, verbose: false, model: 'fluxverys', system: null, append: null, allowed: [], disallowed: [], addDirs: [], prompt: [] };
let ALT = null;
for (let i = 0; i < ham.length; i++) {
  const a = ham[i], v = () => ham[++i];
  if (a === '-p' || a === '--print') SEC.print = true;
  else if (a === '-c' || a === '--continue') SEC.cont = true;
  else if (a === '-r' || a === '--resume') SEC.resume = ham[i + 1] && !ham[i + 1].startsWith('-') ? v() : '';
  else if (a === '--dangerously-skip-permissions') SEC.skip = true;
  else if (a === '--permission-mode') SEC.mode = v();
  else if (a === '--output-format') SEC.format = v();
  else if (a === '--max-turns') SEC.maxTurns = +v();
  else if (a === '--verbose') SEC.verbose = true;
  else if (a === '--model') SEC.model = v();
  else if (a === '--system-prompt') SEC.system = v();
  else if (a === '--append-system-prompt') SEC.append = v();
  else if (a === '--allowedTools' || a === '--allowed-tools') SEC.allowed.push(...v().split(/[ ,]+/));
  else if (a === '--disallowedTools' || a === '--disallowed-tools') SEC.disallowed.push(...v().split(/[ ,]+/));
  else if (a === '--add-dir') SEC.addDirs.push(path.resolve(v()));
  else if (a === '-v' || a === '--version') { console.log(`${SURUM} (Fluxverys)`); process.exit(0); }
  else if (a === '-h' || a === '--help') { yardim(); process.exit(0); }
  else if (!ALT && SEC.prompt.length === 0 && ['login', 'logout', 'update', 'doctor', 'config', 'mcp', 'usage', 'status'].includes(a)) ALT = a;
  else SEC.prompt.push(a);
}
if (SEC.skip) SEC.mode = 'bypassPermissions';

function yardim() {
  console.log(`Kullanım: fluxverys [seçenekler] [komut] [istem]

Fluxverys — varsayılan olarak etkileşimli oturum açar; -p/--print ile tek seferlik çalışır.

Argümanlar:
  istem                                   Başlangıç istemi

Seçenekler:
  -p, --print                             Cevabı yazdır ve çık (borular için)
  -c, --continue                          Bu klasördeki son konuşmayı sürdür
  -r, --resume [oturum]                   Bir konuşmayı sürdür (boşsa listeden seç)
  --dangerously-skip-permissions          Tüm izin sorularını atla (yalnız güvendiğiniz klasörlerde)
  --permission-mode <mod>                 default | acceptEdits | plan | bypassPermissions
  --output-format <biçim>                 text | json | stream-json (yalnız --print ile)
  --max-turns <n>                         En fazla araç turu (--print)
  --allowedTools <araçlar>                İzin sormadan kullanılacak araçlar (ör. "Bash Edit")
  --disallowedTools <araçlar>             Kapatılacak araçlar
  --add-dir <klasör>                      Ek çalışma klasörü
  --system-prompt <metin>                 Sistem talimatını değiştir
  --append-system-prompt <metin>          Sistem talimatına ekle
  --model <ad>                            Model (varsayılan: fluxverys)
  --verbose                               Ayrıntılı çıktı
  -v, --version                           Sürüm
  -h, --help                              Yardım

Komutlar:
  login                                   Sunucuya giriş (adres + anahtar)
  logout                                  Çıkış (anahtarı sil)
  usage                                   Kullanım istatistikleri
  status                                  Bağlantı ve model durumu
  doctor                                  Kurulum ve bağlantı denetimi
  update                                  Son sürüme güncelle
  config get|set|list [anahtar] [değer]   Ayarlar

Oturum içinde: /help yazın. "!" ile başlayan satır doğrudan kabukta çalışır, "#" ile başlayan satır FLUXVERYS.md'ye not olarak eklenir.
Shift+Tab izin modunu değiştirir, Esc çalışan cevabı durdurur.`);
}

/* ================= yardımcılar ================= */
async function soruSor(soru, gizli = false) {
  const r = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (gizli) r._writeToOutput = (s) => process.stdout.write(s.includes(soru) ? s : '*');
  const c = await new Promise((ok) => r.question(soru, ok)); r.close(); if (gizli) process.stdout.write('\n'); return c.trim();
}
const basliklar = (a = AYAR) => ({ 'content-type': 'application/json', ...(a.anahtar ? { authorization: 'Bearer ' + a.anahtar } : {}) });
async function saglik(a = AYAR) {
  const t = Date.now(); const r = await fetch(a.adres + '/health', { headers: basliklar(a), signal: AbortSignal.timeout(15000) });
  if (r.status === 401) throw new Error('Anahtar geçersiz (fluxverys login)');
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json(); if (j.baglam) BAGLAM = j.baglam; if (j.ciktiSiniri) CIKTI_SINIRI = j.ciktiSiniri;
  return { ...j, ms: Date.now() - t };
}
function kullanimOku() { try { return JSON.parse(readFileSync(KULLANIM_DOSYA, 'utf8')); } catch { return { gunler: {} }; } }
function kullanimEkle(g, c) {
  const k = kullanimOku(); const gun = new Date().toISOString().slice(0, 10);
  const x = (k.gunler[gun] ??= { istek: 0, girdi: 0, cikti: 0 }); x.istek++; x.girdi += g; x.cikti += c;
  try { mkdirSync(KOK_DIZIN, { recursive: true }); writeFileSync(KULLANIM_DOSYA, JSON.stringify(k)); } catch {}
}
function kullanimYaz() {
  const k = kullanimOku(); const gunler = Object.entries(k.gunler).sort().slice(-14);
  const top = gunler.reduce((t, [, x]) => ({ istek: t.istek + x.istek, girdi: t.girdi + x.girdi, cikti: t.cikti + x.cikti }), { istek: 0, girdi: 0, cikti: 0 });
  console.log(kalin('Kullanım') + soluk('  (kendi sunucunuz — ücret ve sınır yok)'));
  if (OTURUM) console.log(`  Bu oturum:   ${OTURUM.kullanim.istek} istek · ${fmt(OTURUM.kullanim.girdi)} girdi · ${fmt(OTURUM.kullanim.cikti)} çıktı token · ortalama ${OTURUM.kullanim.hiz ? Math.round(OTURUM.kullanim.hiz) + ' token/sn' : '-'}`);
  console.log(`  Son 14 gün:  ${top.istek} istek · ${fmt(top.girdi)} girdi · ${fmt(top.cikti)} çıktı token`);
  for (const [g, x] of gunler) console.log(soluk(`    ${g}  ${String(x.istek).padStart(4)} istek  ${fmt(x.girdi).padStart(7)} girdi  ${fmt(x.cikti).padStart(7)} çıktı`));
}
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));

/* ================= alt komutlar ================= */
async function login() {
  const adres = ((await soruSor(`Sunucu adresi${AYAR.adres ? ` (${AYAR.adres})` : ''}: `)) || AYAR.adres).replace(/\/+$/, '');
  const anahtar = (await soruSor('Anahtar: ', true)) || AYAR.anahtar;
  try { await saglik({ adres, anahtar }); ayarYaz({ adres, anahtar }); Object.assign(AYAR, { adres, anahtar }); console.log(yesil('✓ Giriş yapıldı.')); return true; }
  catch (e) { console.log(kirmizi('✗ Giriş başarısız: ' + e.message)); return false; }
}
function logout() { ayarYaz({ anahtar: '' }); AYAR.anahtar = ''; console.log('Çıkış yapıldı.'); }
async function durumYaz() {
  console.log(`${kalin('Fluxverys')} ${SURUM}\n  Sunucu:     ${AYAR.adres || '(yok)'}\n  Giriş:      ${AYAR.anahtar ? 'var' : 'yok'}\n  Model:      ${SEC.model}\n  Klasör:     ${process.cwd()}\n  İzin modu:  ${MOD_AD[SEC.mode] ?? SEC.mode}`);
  try { const s = await saglik(); console.log(`  Bağlantı:   ${yesil('açık')} (${s.ms} ms) · ana model ${s.ana === 'loaded' ? yesil('hazır') : sari(s.ana)} · arka plan denetçisi ${s.inceleme === 'loaded' ? yesil('hazır') : sari(s.inceleme)}`); }
  catch (e) { console.log(`  Bağlantı:   ${kirmizi(e.message)}`); }
}
async function doctor() {
  const ok = (t, d) => console.log(`  ${d ? yesil('✓') : kirmizi('✗')} ${t}`);
  console.log(kalin('Fluxverys denetimi'));
  ok(`Node ${process.version}`, +process.versions.node.split('.')[0] >= 18);
  ok(`Ayar dosyası ${AYAR_DOSYA}`, existsSync(AYAR_DOSYA));
  ok('Sunucu adresi tanımlı', !!AYAR.adres); ok('Anahtar tanımlı', !!AYAR.anahtar);
  try { const s = await saglik(); ok(`Sunucuya ulaşıldı (${s.ms} ms)`, true); ok(`Ana model ${s.ana}`, s.ana === 'loaded'); ok(`Arka plan denetçisi ${s.inceleme}`, s.inceleme === 'loaded'); }
  catch (e) { ok('Sunucu: ' + e.message, false); }
  try { execSync(process.platform === 'win32' ? 'powershell -NoProfile -Command "exit 0"' : 'bash -c true', { stdio: 'ignore' }); ok('Kabuk çalışıyor', true); } catch { ok('Kabuk çalışmıyor', false); }
}
async function guncelle() {
  console.log('Güncelleniyor…');
  try { execSync('npm install -g github:AbdulkadirCansiz/fluxverys-cli', { stdio: 'inherit' }); console.log(yesil('✓ Güncellendi.')); } catch { console.log(kirmizi('Güncellenemedi.')); }
}
function config(argv) {
  const [islem, k, ...d] = argv; let a = {}; try { a = JSON.parse(readFileSync(AYAR_DOSYA, 'utf8')); } catch {}
  const goster = (o) => Object.fromEntries(Object.entries(o).map(([x, y]) => [x, x === 'anahtar' && y ? '••••' + String(y).slice(-4) : y]));
  if (!islem || islem === 'list') console.log(JSON.stringify(goster(a), null, 2));
  else if (islem === 'get') console.log(k === 'anahtar' ? '(gizli)' : a[k] ?? '');
  else if (islem === 'set') { ayarYaz({ [k]: d.join(' ') }); console.log(`${k} kaydedildi.`); }
  else console.log('Kullanım: fluxverys config get|set|list [anahtar] [değer]');
}
if (ALT === 'login') { await login(); process.exit(0); }
if (ALT === 'logout') { logout(); process.exit(0); }
if (ALT === 'doctor') { await doctor(); process.exit(0); }
if (ALT === 'update') { await guncelle(); process.exit(0); }
if (ALT === 'config') { config(SEC.prompt); process.exit(0); }
if (ALT === 'usage') { kullanimYaz(); process.exit(0); }
if (ALT === 'mcp') { console.log('MCP sunucuları bu sürümde desteklenmiyor.'); process.exit(0); }
if (ALT === 'status') { await durumYaz(); process.exit(0); }
if (!AYAR.adres || !AYAR.anahtar) {
  if (SEC.print || !process.stdin.isTTY) { console.error('Giriş yapılmamış: fluxverys login'); process.exit(1); }
  console.log(sari('Giriş yapılmamış.')); if (!(await login())) process.exit(1);
}

/* ================= araçlar (claude ile aynı adlar) ================= */
let CWD = process.cwd();
const YOK_SAY = new Set(['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', '.venv', 'venv', '.cache', 'coverage', '.idea', '.vs', 'bin', 'obj']);
const tamYol = (y) => path.resolve(CWD, String(y || '.').replace(/^~(?=$|[\\/])/, os.homedir()));
const kisalt = (s, n = 20000) => (s.length > n ? s.slice(0, n) + `\n…(${s.length - n} karakter kesildi)` : s);
const goreli = (y) => { const r = path.relative(CWD, y); return (r.startsWith('..') ? y : r).split(path.sep).join('/'); };
function* yuru(kok, d = 0) {
  if (d > 14) return;
  let l = []; try { l = readdirSync(kok, { withFileTypes: true }); } catch { return; }
  for (const o of l) { if (YOK_SAY.has(o.name)) continue; const y = path.join(kok, o.name); if (o.isDirectory()) yield* yuru(y, d + 1); else if (o.isFile()) yield y; }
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
  return new RegExp('^' + r + '$', 'i');
}
function klasorListe(y) {
  const l = readdirSync(y, { withFileTypes: true }).filter((o) => !YOK_SAY.has(o.name)).sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
  return `${goreli(y) || '.'} klasörü (${l.length} öğe):\n` + l.slice(0, 300).map((o) => (o.isDirectory() ? o.name + '/' : o.name)).join('\n');
}
const DEGISEN = new Set();
// Yazılan dosyayı türüne göre hızlıca denetler; hata varsa araç sonucuna eklenir ki model hemen düzeltsin
function sozdizimiDenetle(y) {
  const uz = path.extname(y).toLowerCase();
  const calistir = (k, a) => { try { execSync(`${k} ${a}`, { cwd: CWD, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 }); return null; } catch (e) { return String(e.stderr || e.stdout || e.message).trim().split('\n').slice(0, 8).join('\n'); } };
  const q = JSON.stringify(y);
  let h = null;
  try {
    if (['.js', '.mjs', '.cjs'].includes(uz)) h = calistir('node --check', q);
    else if (uz === '.json') { try { JSON.parse(readFileSync(y, 'utf8')); } catch (e) { h = e.message; } }
    else if (uz === '.py') h = calistir(process.platform === 'win32' ? 'python -m py_compile' : 'python3 -m py_compile', q);
    else if (uz === '.sh' && process.platform !== 'win32') h = calistir('bash -n', q);
    else if (uz === '.php') h = calistir('php -l', q);
    else return '';
  } catch { return ''; }
  return h ? `\n⚠ SÖZDİZİMİ HATASI (düzelt):\n${h}` : '\n✓ sözdizimi denetimi geçti';
}
let todolar = [];
let aktifKomut = null;

const ARACLAR = {
  Read: {
    tanim: 'Dosya okur (satır numaralı). Klasör verilirse içeriğini listeler. Büyük dosyada offset/limit ile parça oku. Görsel/ikili dosyaları okumaz.',
    param: { file_path: ['string', 'Dosya ya da klasör yolu'], offset: ['integer', 'Başlangıç satırı (1 tabanlı)', 0], limit: ['integer', 'Satır sayısı', 0] },
    salt: true,
    calis({ file_path, offset = 1, limit = 2000 }) {
      const y = tamYol(file_path);
      if (!existsSync(y)) throw new Error(`Bulunamadı: ${file_path}. Glob ile doğru yolu bul.`);
      if (statSync(y).isDirectory()) return klasorListe(y);
      const buf = readFileSync(y); if (buf.subarray(0, 8000).includes(0)) return `İkili dosya (${buf.length} bayt), metin olarak okunamaz.`;
      const s = buf.toString('utf8').split('\n'); const b = Math.max(1, offset || 1); const p = s.slice(b - 1, b - 1 + (limit || 2000));
      return kisalt(p.map((x, i) => `${String(b + i).padStart(5)}\t${x}`).join('\n'), 40000) + (b - 1 + p.length < s.length ? `\n…(toplam ${s.length} satır; devamı için offset kullan)` : '');
    },
  },
  Write: {
    tanim: 'Dosyayı verilen içerikle oluşturur ya da tamamen yeniden yazar. Klasörleri kendisi açar.',
    param: { file_path: ['string', 'Dosya yolu'], content: ['string', 'Dosyanın tam içeriği'] },
    duzenleme: true,
    ozet: (a) => `${a.file_path} (${String(a.content ?? '').split('\n').length} satır)`,
    calis({ file_path, content }) {
      if (!file_path) throw new Error('file_path eksik. Yazılacak dosyanın yolunu ver (ör. src/app.js).');
      if (content === undefined) throw new Error('content eksik. Çıktın kesilmiş olabilir; dosyayı daha küçük parçalarla yaz (önce Write ile iskelet, sonra Edit ile bölüm bölüm ekle).');
      const y = tamYol(file_path); if (existsSync(y) && statSync(y).isDirectory()) throw new Error(`${file_path} bir klasör; içine dosya adı ver (ör. ${file_path}/index.js).`);
      mkdirSync(path.dirname(y), { recursive: true }); const vardi = existsSync(y); writeFileSync(y, content ?? ''); DEGISEN.add(y);
      return `${vardi ? 'Güncellendi' : 'Oluşturuldu'}: ${goreli(y)} (${String(content ?? '').split('\n').length} satır)` + sozdizimiDenetle(y);
    },
  },
  Edit: {
    tanim: 'Dosyada old_string metnini new_string ile değiştirir. old_string dosyada birebir ve tek kez geçmeli (replace_all=true ise hepsi). Önce Read ile oku.',
    param: { file_path: ['string', 'Dosya yolu'], old_string: ['string', 'Değişecek metin, birebir'], new_string: ['string', 'Yeni metin'], replace_all: ['boolean', 'Tüm geçişler', 0] },
    duzenleme: true,
    ozet: (a) => `${a.file_path}\n${kirmizi('- ' + String(a.old_string ?? '').split('\n').slice(0, 8).join('\n- '))}\n${yesil('+ ' + String(a.new_string ?? '').split('\n').slice(0, 8).join('\n+ '))}`,
    calis({ file_path, old_string, new_string, replace_all }) {
      if (!file_path) throw new Error('file_path eksik.');
      const y = tamYol(file_path); const s = readFileSync(y, 'utf8'); const n = old_string ? s.split(old_string).length - 1 : 0;
      if (!n) throw new Error('old_string dosyada yok. Read ile okuyup birebir kopyala.');
      if (n > 1 && !replace_all) throw new Error(`old_string ${n} kez geçiyor; daha uzun bir parça ver ya da replace_all=true.`);
      writeFileSync(y, replace_all ? s.split(old_string).join(new_string) : s.replace(old_string, () => new_string)); DEGISEN.add(y);
      return `Düzenlendi: ${goreli(y)} (${replace_all ? n : 1} yer)` + sozdizimiDenetle(y);
    },
  },
  Glob: {
    tanim: 'Dosya adlarını glob deseniyle bulur (ör. "**/*.ts"). node_modules, .git vb. atlanır.',
    param: { pattern: ['string', 'Glob deseni'], path: ['string', 'Klasör', 0] },
    salt: true,
    calis({ pattern = '**/*', path: k = '.' }) {
      const kok = tamYol(k); const rx = globRegex(pattern); const l = [];
      for (const y of yuru(kok)) { const g = path.relative(kok, y).split(path.sep).join('/'); if (rx.test(g) || rx.test(path.basename(y))) { l.push(goreli(y)); if (l.length >= 500) break; } }
      return l.length ? l.join('\n') : 'Eşleşen dosya yok.';
    },
  },
  Grep: {
    tanim: 'Dosya içeriklerinde regex arar; dosya:satır: metin döner.',
    param: { pattern: ['string', 'Regex'], path: ['string', 'Klasör ya da dosya', 0], glob: ['string', 'Dosya filtresi (ör. "*.js")', 0], '-i': ['boolean', 'Büyük/küçük duyarsız', 0] },
    salt: true,
    calis(a) {
      const rx = new RegExp(a.pattern, a['-i'] ? 'i' : ''); const dr = a.glob ? globRegex(a.glob) : null; const l = [];
      const hedef = tamYol(a.path || '.'); const dosyalar = existsSync(hedef) && statSync(hedef).isFile() ? [hedef] : yuru(hedef);
      for (const y of dosyalar) {
        if (dr && !dr.test(path.basename(y)) && !dr.test(goreli(y))) continue;
        let s; try { if (statSync(y).size > 3e6) continue; s = readFileSync(y, 'utf8'); } catch { continue; } if (s.includes('\0')) continue;
        s.split('\n').forEach((x, i) => { if (l.length < 300 && rx.test(x)) l.push(`${goreli(y)}:${i + 1}: ${x.trim().slice(0, 240)}`); });
        if (l.length >= 300) break;
      }
      return l.length ? l.join('\n') + (l.length >= 300 ? '\n…(300 sonuçta KESİLDİ — bu tüm eşleşmeler DEĞİL; sayım için Bash ile grep -c kullan)' : `\n(toplam ${l.length} eşleşme)`) : 'Eşleşme yok.';
    },
  },
  Bash: {
    tanim: `Kabukta komut çalıştırır (${process.platform === 'win32' ? 'PowerShell' : 'bash'}). Test, derleme, git, paket kurma için. Etkileşimli ya da bitmeyen (sunucu) komutları çalıştırma; gerekirse arka planda başlat.`,
    param: { command: ['string', 'Komut'], timeout: ['integer', 'Zaman aşımı (ms, varsayılan 120000)', 0], description: ['string', 'Komutun ne yaptığı (5-10 kelime)', 0] },
    ozet: (a) => a.command,
    calis({ command, timeout = 120000 }) {
      return new Promise((ok) => {
        const [k, ar] = process.platform === 'win32' ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]] : ['bash', ['-lc', command]];
        const p = spawn(k, ar, { cwd: CWD, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] }); let c = '', bitti = false;
        const b = SEC.print ? { dur() {} } : bekleyici('Komut çalışıyor');
        const ekle = (d) => { c += d; if (c.length > 300000) c = c.slice(-300000); };
        p.stdout.on('data', ekle); p.stderr.on('data', ekle);
        const bitir = (kod, ek = '') => {
          if (bitti) return; bitti = true; clearTimeout(z); b.dur(); aktifKomut = null;
          // arka plana atılan süreçler (&) çıkış kanalını açık tutar; ana kabuk bitince beklemeyi bırak
          try { p.stdout.destroy(); p.stderr.destroy(); } catch {}
          ok(kisalt(`çıkış kodu ${kod}${ek}\n${c}`, 30000));
        };
        const z = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} bitir('?', ` (zaman aşımı ${timeout} ms — uzun süren/sunucu komutlarını arka planda başlat: komut > log.txt 2>&1 &)`); }, timeout || 120000);
        aktifKomut = { durdur: () => { try { p.kill('SIGKILL'); } catch {} bitir('?', ' (kullanıcı durdurdu)'); } };
        p.on('exit', (kod) => setTimeout(() => bitir(kod), 300));
        p.on('close', (kod) => bitir(kod));
        p.on('error', (e) => { bitti = true; clearTimeout(z); b.dur(); aktifKomut = null; ok('Çalıştırılamadı: ' + e.message); });
      });
    },
  },
  TodoWrite: {
    tanim: 'Çok adımlı işlerde yapılacaklar listesini yazar/günceller. Her öğe: content, status (pending|in_progress|completed).',
    param: { todos: ['array', 'Yapılacaklar [{content, status}]'] },
    salt: true,
    calis({ todos }) {
      todolar = Array.isArray(todos) ? todos : [];
      console.log(todolar.map((t) => `  ${t.status === 'completed' ? yesil('☒') : t.status === 'in_progress' ? sari('◐') : '☐'} ${t.status === 'completed' ? soluk(t.content) : t.content}`).join('\n'));
      return 'Liste güncellendi.';
    },
  },
};
const araclarAktif = () => Object.entries(ARACLAR).filter(([ad]) => !SEC.disallowed.includes(ad) && !(SEC.mode === 'plan' && !ARACLAR[ad].salt));
const aracTanim = () => araclarAktif().map(([ad, a]) => ({
  type: 'function',
  function: {
    name: ad, description: a.tanim,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(Object.entries(a.param).map(([k, [t, d]]) => [k, t === 'array' ? { type: 'array', description: d, items: { type: 'object', properties: { content: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] } }, required: ['content', 'status'] } } : { type: t, description: d }])),
      required: Object.entries(a.param).filter(([, v]) => v[2] !== 0).map(([k]) => k),
    },
  },
}));

/* ================= sistem talimatı ================= */
function projeNotu() {
  const out = [];
  for (const y of [path.join(os.homedir(), '.fluxverys', 'FLUXVERYS.md'), ...['FLUXVERYS.md', 'CLAUDE.md', 'AGENTS.md'].map((x) => path.join(CWD, x))]) {
    if (existsSync(y)) try { out.push(`# Talimat (${y})\n` + kisalt(readFileSync(y, 'utf8'), 10000)); if (!y.includes('.fluxverys')) break; } catch {}
  }
  return out.length ? '\n\n' + out.join('\n\n') : '';
}
const DERS_DOSYA = path.join(KOK_DIZIN, 'dersler.md');
function derslerMetni() { try { const l = readFileSync(DERS_DOSYA, 'utf8').trim().split('\n').filter(Boolean).slice(-25); return l.length ? '\n\n# Geçmiş hatalardan dersler (tekrarlama)\n' + l.join('\n') : ''; } catch { return ''; } }
function dersEkle(t) { try { mkdirSync(KOK_DIZIN, { recursive: true }); appendFileSync(DERS_DOSYA, `- ${new Date().toISOString().slice(0, 10)}: ${t.replace(/\s+/g, ' ').slice(0, 220)}\n`); } catch {} }
function gitBilgi() { try { return '\nGit dalı: ' + execSync('git rev-parse --abbrev-ref HEAD', { cwd: CWD, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } }
function sistem() {
  if (SEC.system) return SEC.system;
  return `Sen Fluxverys'sin: kullanıcının bilgisayarında terminalde çalışan, hızlı ve becerikli bir yazılım geliştirme ajanısın. Kullanıcının dilinde (çoğunlukla Türkçe) konuş.
İşleri araçlarla kendin yap: Read, Write, Edit, Glob, Grep, Bash, TodoWrite.
- Hemen işe başla. Uzun açıklama, onay sorusu, plan anlatımı yapma; doğrudan dosyaları oluştur/düzenle, komutları çalıştır.
- Yeni proje istenirse klasör yapısını ve tüm dosyaları kendin oluştur, bağımlılıkları kur, çalıştırıp doğrula.
- Var olan kodu değiştirmeden önce Read ile oku; küçük değişiklikte Edit, yeni dosya ya da baştan yazımda Write kullan.
- Kodu tahmin etme; Glob/Grep ile bul. Klasör içeriğini görmek için Read'e klasör yolunu ver.
- Değişiklikten sonra test/derleme/çalıştırma ile doğrula, hata varsa düzelt.
- Testler bağımsız ve tekrarlanabilir olmalı: geçici veri/dosya kullan, sonunda temizle. Testleri İKİ KEZ üst üste çalıştır; ikincisinde de geçmeli.
- Kod kalitesi: hataları ele al, girdileri doğrula, sihirli sayı ve kopya kod bırakma, anlamlı adlar kullan.
- 3+ adımlı işlerde TodoWrite ile liste tut.
- Bitince ne yaptığını 1-4 satırda söyle. Yapmadığını yaptım deme.
UYDURMAMA (en önemli kural):
- Görmediğin dosya, fonksiyon, sayı, çıktı, sürüm, API hakkında asla tahminle konuşma; önce araçla bak. Sayı/istatistik gerekiyorsa komutla ölç.
- Araç çıktısında olmayan bir sonucu "oldu/geçti/çalışıyor" diye yazma. Test çalıştırmadıysan "test edilmedi" de.
- Kesilmiş (…kesildi) çıktıyı tam sonuç sayma.
- Emin değilsen bunu açıkça söyle ve nasıl doğrulanacağını yaz.
${SEC.mode === 'plan' ? '\nPLAN MODU: Dosya değiştirme ve komut çalıştırma kapalı. Yalnız oku, incele ve ayrıntılı bir uygulama planı yaz.\n' : ''}
Çalışma klasörü: ${CWD}${SEC.addDirs.length ? '\nEk klasörler: ' + SEC.addDirs.join(', ') : ''}
İşletim sistemi: ${process.platform} ${os.release()}${process.platform === 'win32' ? ' (Bash aracı PowerShell çalıştırır)' : ''}${gitBilgi()}
Bugün: ${new Date().toISOString().slice(0, 10)}${projeNotu()}${derslerMetni()}${SEC.append ? '\n\n' + SEC.append : ''}`;
}

/* ================= oturum kaydı ================= */
const projeDizin = (k = CWD) => path.join(KOK_DIZIN, 'projects', crypto.createHash('sha1').update(k.toLowerCase()).digest('hex').slice(0, 16));
function oturumYeni() { OTURUM = { id: crypto.randomUUID(), cwd: CWD, olusturuldu: Date.now(), guncellendi: Date.now(), baslik: '', mesajlar: [], kullanim: { istek: 0, girdi: 0, cikti: 0, hiz: 0 } }; }
function oturumKaydet() {
  if (!OTURUM || !OTURUM.mesajlar.length) return;
  OTURUM.guncellendi = Date.now(); if (!OTURUM.baslik) OTURUM.baslik = String(OTURUM.mesajlar.find((m) => m.role === 'user')?.content ?? '').slice(0, 70);
  try { const pd = projeDizin(OTURUM.cwd); mkdirSync(pd, { recursive: true }); writeFileSync(path.join(pd, OTURUM.id + '.json'), JSON.stringify(OTURUM)); } catch {}
}
function dizindekiler(pd) {
  try { return readdirSync(pd).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(readFileSync(path.join(pd, f), 'utf8')); } catch { return null; } }).filter(Boolean); } catch { return []; }
}
// hepsi=true: tüm klasörlerdeki konuşmalar
function oturumlar(hepsi = false) {
  let l = [];
  if (hepsi) { try { for (const d of readdirSync(path.join(KOK_DIZIN, 'projects'))) l.push(...dizindekiler(path.join(KOK_DIZIN, 'projects', d))); } catch {} }
  else l = dizindekiler(projeDizin());
  return l.sort((a, b) => b.guncellendi - a.guncellendi);
}
const zaman = (t) => new Date(t).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/* ================= model çağrısı ================= */
function bekleyici(metin) {
  if (!tty || SEC.print) return { dur() {}, yaz() {} };
  const k = ['✻', '✶', '✳', '✢', '·', '✢', '✳', '✶']; let i = 0; const bas = Date.now(); let m = metin;
  const t = setInterval(() => process.stdout.write(`\r${mor(k[i++ % k.length])} ${soluk(`${m}… (${Math.round((Date.now() - bas) / 1000)} sn · esc durdurur)`)}\x1b[K`), 120);
  return { dur() { clearInterval(t); process.stdout.write('\r\x1b[2K'); }, yaz(x) { m = x; } };
}
let kontrol = null;
let iptalIstendi = false;
const iptalHatasi = () => { const e = new Error('Durduruldu'); e.name = 'AbortError'; return e; };
const iptalDenetle = () => { if (iptalIstendi) throw iptalHatasi(); };
async function modelCagir(mesajlar, { araclarla = true, model = SEC.model, sessiz = false, maxTokens = Math.min(CIKTI_SINIRI, TUR_CIKTI), dusun = false } = {}) {
  // bağlama sığacak kadar çıktı iste (girdi + çıktı ≤ bağlam)
  const tahminiGirdi = Math.round((JSON.stringify(mesajlar).length + (araclarla ? 6000 : 0)) / 3);
  const govde = { model, messages: mesajlar, stream: true, stream_options: { include_usage: true }, max_tokens: Math.max(512, Math.min(maxTokens, BAGLAM - tahminiGirdi - 256)), temperature: dusun ? 0.6 : 0.3, chat_template_kwargs: { enable_thinking: !!dusun } };
  if (araclarla) { govde.tools = aracTanim(); govde.tool_choice = 'auto'; }
  const b = sessiz ? { dur() {}, yaz() {} } : bekleyici('Düşünüyor');
  let r, deneme = 0;
  for (;;) {
    iptalDenetle();
    kontrol = new AbortController();
    try {
      r = await fetch(AYAR.adres + '/v1/chat/completions', { method: 'POST', headers: basliklar(), body: JSON.stringify(govde), signal: kontrol.signal });
      if (r.ok) break;
      const t = await r.text();
      if (r.status === 401) { b.dur(); throw new Error('Anahtar geçersiz. /login'); }
      if (r.status === 400 && /exceed|context/i.test(t)) { b.dur(); const e = new Error('Bağlam doldu'); e.baglamAsimi = true; throw e; }
      if (r.status === 500 && /parse tool call|Failed to parse/i.test(t)) { b.dur(); const e = new Error('Araç çağrısı bozuk'); e.bozukArac = true; throw e; }
      if (r.status >= 500 && deneme < 6) { deneme++; b.yaz(`Sunucu hazırlanıyor, tekrar deneniyor (${deneme}/6)`); await new Promise((ok) => setTimeout(ok, 3000 * deneme)); continue; }
      b.dur(); throw new Error(`Sunucu hatası ${r.status}: ${t.slice(0, 200)}`);
    } catch (e) {
      if (e.name === 'AbortError') { b.dur(); throw e; }
      if (deneme < 6 && !e.baglamAsimi && !e.bozukArac && !/Anahtar|Sunucu hatası/.test(e.message)) { deneme++; b.yaz(`Bağlantı kurulamadı, tekrar deneniyor (${deneme}/6)`); await new Promise((ok) => setTimeout(ok, 3000 * deneme)); continue; }
      b.dur(); throw e;
    }
  }
  let metin = '', basladi = false, kullanim = null, bitis = null, dusunce = 0; const cagrilar = []; const t0 = Date.now();
  const dec = new TextDecoder(); let tampon = '';
  // kısır döngü koruması: düşünme bütçesi ve tekrar algılama
  let ozelHata = null, sonDenetim = 0, akis = '';
  const tekrarVar = (t) => { if (t.length < 3000) return false; const orn = t.slice(-160); return t.slice(-8000).split(orn).length - 1 >= 4; };
  const durdur = (tur, msj) => { if (ozelHata) return; ozelHata = new Error(msj); ozelHata[tur] = true; try { kontrol.abort(); } catch {} };
  try {
  for await (const parca of r.body) {
    tampon += dec.decode(parca, { stream: true }); let i;
    while ((i = tampon.indexOf('\n')) >= 0) {
      const satir = tampon.slice(0, i).trim(); tampon = tampon.slice(i + 1);
      if (!satir.startsWith('data:')) continue; const v = satir.slice(5).trim(); if (v === '[DONE]') continue;
      let j; try { j = JSON.parse(v); } catch { continue; }
      if (j.error) { b.dur(); throw new Error(j.error.message || JSON.stringify(j.error)); }
      if (j.usage) kullanim = j.usage;
      const d = j.choices?.[0]?.delta ?? {}; if (j.choices?.[0]?.finish_reason) bitis = j.choices[0].finish_reason;
      if (d.reasoning_content) { dusunce += d.reasoning_content.length; akis += d.reasoning_content; b.yaz(`Düşünüyor · ${fmt(Math.round(dusunce / 3.5))} token`); if (dusunce / 3.5 > DUSUNME_BUTCESI) durdur('dusunmeAsimi', 'Düşünme bütçesi aşıldı'); }
      if (d.content) akis += d.content;
      if (akis.length - sonDenetim > 2000) { sonDenetim = akis.length; if (akis.length > 200000) akis = akis.slice(-20000); if (tekrarVar(akis)) durdur('tekrar', 'Model aynı metni tekrarlıyor'); }
      if (d.content) {
        metin += d.content;
        if (!sessiz && !/<tool_call>/.test(metin)) { if (!basladi) { b.dur(); basladi = true; if (!SEC.print) process.stdout.write(mor('⏺ ')); } if (SEC.format === 'text') process.stdout.write(d.content); else if (SEC.format === 'stream-json') console.log(JSON.stringify({ type: 'text', text: d.content })); }
      }
      if (d.tool_calls?.length) { const tc0 = cagrilar[d.tool_calls[0].index ?? 0]; const argUz = (tc0?.function.arguments.length ?? 0) + (d.tool_calls[0].function?.arguments?.length ?? 0); const adx = tc0?.function.name || d.tool_calls[0].function?.name || 'araç'; b.yaz(`${adx} hazırlanıyor · ${fmt(argUz)} karakter`); }
      for (const tc of d.tool_calls ?? []) {
        const c = (cagrilar[tc.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
        if (tc.id) c.id = tc.id; if (tc.function?.name) c.function.name += tc.function.name; if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
        if (tc.function?.arguments) akis += tc.function.arguments;
      }
    }
  }
  } catch (e) { b.dur(); if (ozelHata) { if (basladi) process.stdout.write('\n'); kontrol = null; throw ozelHata; } throw e; }
  if (!basladi) b.dur(); else if (SEC.format === 'text' && !metin.endsWith('\n')) process.stdout.write('\n');
  kontrol = null;
  if (!cagrilar.length && /<tool_call>/.test(metin)) {
    for (const m of metin.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g)) {
      try { const o = JSON.parse(m[1]); cagrilar.push({ id: '', type: 'function', function: { name: o.name, arguments: JSON.stringify(o.arguments ?? o.parameters ?? {}) } }); } catch {}
    }
  }
  cagrilar.forEach((c, i) => { if (!c.id) c.id = 'c' + i + Date.now().toString(36); });
  if (kullanim && OTURUM) {
    const sn = (Date.now() - t0) / 1000; OTURUM.kullanim.istek++; OTURUM.kullanim.girdi += kullanim.prompt_tokens || 0; OTURUM.kullanim.cikti += kullanim.completion_tokens || 0;
    if (sn > 0.3 && kullanim.completion_tokens) OTURUM.kullanim.hiz = kullanim.completion_tokens / sn;
    OTURUM.sonGirdi = kullanim.prompt_tokens || 0; kullanimEkle(kullanim.prompt_tokens || 0, kullanim.completion_tokens || 0);
  }
  return { metin: metin.replace(/<tool_call>[\s\S]*?<\/tool_call>/g, '').trim(), cagrilar: cagrilar.filter((c) => c && c.function.name), kesildi: bitis === 'length' };
}

/* ================= izinler ================= */
const oturumIzin = new Set();
async function izinAl(ad, arac, a) {
  if (arac.salt || SEC.mode === 'bypassPermissions' || SEC.allowed.includes(ad) || oturumIzin.has(ad)) return true;
  if (arac.duzenleme && SEC.mode === 'acceptEdits') return true;
  if (SEC.print || !process.stdin.isTTY) return false;
  const ozet = arac.ozet ? arac.ozet(a) : '';
  console.log(`\n${sari('╭─ ' + (ad === 'Bash' ? 'Komut çalıştırılsın mı?' : 'Dosya değişsin mi?'))}\n${ozet.split('\n').map((x) => sari('│ ') + x).join('\n')}\n${sari('╰─')}`);
  console.log(`  ${kalin('1')} Evet   ${kalin('2')} Evet, bu oturumda ${ad} için hep sorma   ${kalin('3')} Hayır`);
  const c = (await satirOku('1/2/3 › ')).trim().toLowerCase();
  if (c === '2' || c.startsWith('t')) { oturumIzin.add(ad); return true; }
  return c === '1' || c === '' || c.startsWith('e') || c === 'y';
}

/* ================= arka plan denetçisi ================= */
let incelemeNotu = null, incelemeSuruyor = false;
function arkaPlanIncele() {
  if (!DEGISEN.size || incelemeSuruyor) return;
  const dosyalar = [...DEGISEN]; DEGISEN.clear(); incelemeSuruyor = true;
  const icerik = dosyalar.map((y) => { try { return `### ${goreli(y)}\n${kisalt(readFileSync(y, 'utf8'), 6000)}`; } catch { return ''; } }).join('\n\n').slice(0, 20000);
  modelCagir([
    { role: 'system', content: 'Kod denetçisisin. Verilen dosyalarda gerçek hata (sözdizimi, mantık, eksik import, çalışmayacak kod, güvenlik açığı) ara. Varsa en fazla 5 madde, dosya:satır ile kısa yaz. Hata yoksa yalnız TAMAM yaz. Stil yorumu yapma.' },
    { role: 'user', content: icerik },
  ], { araclarla: false, model: 'fluxverys-inceleme', sessiz: true, maxTokens: 700 })
    .then(({ metin }) => { if (metin && !/^\s*TAMAM\.?\s*$/i.test(metin) && !/^\s*TAMAM\b/i.test(metin.trim().slice(0, 8))) incelemeNotu = metin.trim(); })
    .catch(() => {}).finally(() => { incelemeSuruyor = false; });
}

/* ================= ajan döngüsü ================= */
let mesajlar = [];
const sistemMesaji = () => ({ role: 'system', content: sistem() });
function bagamSigdir() {
  const tahmin = () => mesajlar.reduce((t, m) => t + JSON.stringify(m).length, 0) / 3.2;
  for (const m of mesajlar) { if (tahmin() < BAGLAM * 0.7) break; if (m.role === 'tool' && m.content.length > 500) m.content = m.content.slice(0, 400) + '\n…(eski çıktı kısaltıldı)'; }
}
// çalışma sürerken kullanıcının yazdığı (komut olmayan) mesajları bir sonraki model adımına ekler
function araMesajlariEkle() {
  const ek = kuyruk.filter((x) => !/^[/!#]/.test(x.trim()));
  if (!ek.length) return;
  for (const x of ek) kuyruk.splice(kuyruk.indexOf(x), 1);
  mesajlar.push({ role: 'user', content: '[Kullanıcı çalışma sırasında ekledi]\n' + ek.join('\n') });
  console.log('\r\x1b[2K' + soluk('  ↳ mesajınız çalışan işe eklendi'));
}
// Bağlam dolunca: önce eski araç çıktılarını kısalt, yetmezse eski konuşmayı özetle (Claude'daki otomatik compact gibi)
const tahminToken = () => Math.round(JSON.stringify(mesajlar).length / 3);
async function sikistir(zorla = false) {
  const sinir = BAGLAM * 0.6;
  if (!zorla && Math.max(OTURUM.sonGirdi || 0, tahminToken()) < BAGLAM * 0.75) return;
  const son = mesajlar.length - 8;
  mesajlar.forEach((m, i) => { if (i < son && m.role === 'tool' && m.content.length > 300) m.content = m.content.slice(0, 200) + '\n…(kısaltıldı)'; if (i < son && m.role === 'assistant' && m.content && m.content.length > 1500) m.content = m.content.slice(0, 1200) + '…'; });
  if (!zorla && tahminToken() < sinir) { OTURUM.sonGirdi = 0; return; }
  // eski kısmı özetle; son 6 mesajı (araç çağrısı zincirini bozmadan) koru
  let kes = Math.max(1, mesajlar.length - 6);
  while (kes < mesajlar.length && mesajlar[kes].role === 'tool') kes++;
  const eski = mesajlar.slice(1, kes); if (!eski.length) return;
  console.log('\r\x1b[2K' + soluk('  ✻ Konuşma uzadı, eski kısmı özetleniyor…'));
  const duz = eski.map((m) => `${m.role === 'tool' ? 'ARAÇ SONUCU' : m.role.toUpperCase()}: ${String(m.content || '').slice(0, 1500)}${m.tool_calls ? ' [araçlar: ' + m.tool_calls.map((c) => c.function.name + ' ' + c.function.arguments.slice(0, 200)).join(', ') + ']' : ''}`).join('\n').slice(-60000);
  let ozet = '';
  try { ({ metin: ozet } = await modelCagir([{ role: 'system', content: 'Konuşma özetleyicisin.' }, { role: 'user', content: 'Aşağıdaki yazılım çalışma oturumunu, devam edebilmek için gereken her şeyle özetle: kullanıcının istekleri, yapılan işler, değişen dosyalar (yollarıyla), önemli kararlar, kalan işler, bilinen hatalar.\n\n' + duz }], { araclarla: false, sessiz: true, maxTokens: 2500 })); } catch {}
  if (!ozet) ozet = duz.slice(-6000);
  mesajlar = [mesajlar[0], { role: 'user', content: '[Önceki konuşmanın özeti]\n' + ozet }, { role: 'assistant', content: 'Anladım, özet üzerinden devam ediyorum.' }, ...mesajlar.slice(kes)];
  OTURUM.mesajlar = mesajlar; OTURUM.sonGirdi = 0; oturumKaydet();
  console.log(soluk('  ✻ Özetlendi, devam ediliyor.'));
}
// Son cevaptaki iddiaları bu görevdeki araç çıktılarıyla karşılaştırır (ikinci model). Sorun varsa metin döner.
async function dogrula(bas) {
  const parca = mesajlar.slice(bas);
  if (!parca.some((m) => m.role === 'tool')) return null;
  const duz = parca.map((m) => `${m.role === 'tool' ? 'ARAÇ ÇIKTISI' : m.role === 'user' ? 'KULLANICI' : 'ASİSTAN'}: ${String(m.content || '').slice(0, 2500)}${m.tool_calls ? ' [çağrı: ' + m.tool_calls.map((c) => c.function.name + ' ' + c.function.arguments.slice(0, 300)).join('; ') + ']' : ''}`).join('\n').slice(-24000);
  try {
    const { metin } = await modelCagir([
      { role: 'system', content: 'Doğrulayıcısın. ASİSTAN\'ın EN SON mesajındaki her somut iddiayı (dosya oluşturuldu, test geçti, sayı, çıktı, çalışıyor vb.) ARAÇ ÇIKTILARI ile karşılaştır. Araç çıktısıyla desteklenmeyen ya da çelişen iddia varsa en fazla 4 madde kısa yaz. Hepsi destekleniyorsa yalnız TAMAM yaz. Stil yorumu yapma.' },
      { role: 'user', content: duz },
    ], { araclarla: false, model: 'fluxverys-inceleme', sessiz: true, maxTokens: 400 });
    const t = (metin || '').trim();
    return !t || /^TAMAM\b/i.test(t) ? null : t;
  } catch { return null; }
}
async function gorev(istek) {
  if (incelemeNotu) { istek += `\n\n[Arka plan denetçisinin önceki değişikliklerle ilgili notu: ${incelemeNotu}]`; incelemeNotu = null; }
  mesajlar.push({ role: 'user', content: istek }); OTURUM.mesajlar = mesajlar;
  const bas = mesajlar.length - 1;
  const sinir = SEC.print ? SEC.maxTurns : 200;
  const gorulen = new Map(); let uzman = 0, duzeltme = 0, hataSayisi = 0, bozuk = 0;
  for (let tur = 0; tur < sinir; tur++) {
    iptalDenetle();
    if (tur > 0) araMesajlariEkle();
    bagamSigdir(); mesajlar[0] = sistemMesaji(); await sikistir();
    let yanit;
    const model = uzman > 0 ? 'fluxverys-uzman' : SEC.model;
    if (uzman > 0) uzman--;
    // kısa sohbet hızlı; kod/araç işinde model önce düşünür
    const dusun = tur > 0 || istek.length > 60 || /yaz|kur|oluştur|düzelt|ekle|hata|bug|test|kod|proje|refactor|implement|fix|build|create|write/i.test(istek);
    try { yanit = await modelCagir(mesajlar, { model, dusun }); }
    catch (e0) {
      let e = e0;
      if (e.dusunmeAsimi || e.tekrar) {
        console.log(sari(`  ◆ ${e.dusunmeAsimi ? 'Model çok uzun düşündü' : 'Model kendini tekrarladı'}; kesildi, düşünmeden yeniden deneniyor.`));
        try { yanit = await modelCagir(mesajlar, { model, dusun: false }); e = null; } catch (e2) { e = e2; }
        if (e && (e.dusunmeAsimi || e.tekrar)) { mesajlar.push({ role: 'user', content: '[Sistem] Döngüye girdin. Kısa ve net ilerle: bir sonraki somut adımı at ya da işi özetleyip bitir.' }); continue; }
      }
      if (e) {
      if (e.bozukArac && bozuk < 3) {
        bozuk++; console.log(sari('  ◆ Model geçersiz bir araç çağrısı üretti (çok uzun içerik), parça parça yazması isteniyor.'));
        mesajlar.push({ role: 'user', content: '[Sistem] Son araç çağrın geçersiz JSON oldu (içerik çok uzundu ya da kesildi). Büyük dosyaları tek seferde yazma: önce Write ile kısa bir iskelet yaz, sonra Edit ile bölüm bölüm (her biri en fazla ~150 satır) ekle.' });
        continue;
      }
      if (!e.baglamAsimi) throw e; await sikistir(true); yanit = await modelCagir(mesajlar, { model, dusun });
      }
    }
    const { metin, cagrilar, kesildi } = yanit;
    if (kesildi && bozuk < 3) {
      bozuk++; console.log(sari('  ◆ Çıktı sınırına takıldı, devam ettiriliyor.'));
      if (cagrilar.length) { mesajlar.push({ role: 'user', content: '[Sistem] Çıktın uzunluk sınırında kesildi, araç çağrısı yarım kaldı ve UYGULANMADI. Dosyayı daha küçük parçalarla yaz (Write ile iskelet, sonra Edit ile bölüm bölüm).' }); continue; }
      mesajlar.push({ role: 'assistant', content: metin }, { role: 'user', content: '[Sistem] Cevabın kesildi, kaldığın yerden devam et.' }); continue;
    }
    mesajlar.push(cagrilar.length ? { role: 'assistant', content: metin, tool_calls: cagrilar } : { role: 'assistant', content: metin });
    oturumKaydet();
    if (!cagrilar.length) {
      // uydurma denetimi: son cevap araç çıktılarıyla uyuşuyor mu?
      if (duzeltme < 2 && SEC.model === 'fluxverys') {
        iptalDenetle(); const b = bekleyici('Doğrulanıyor'); const sorun = await dogrula(bas); b.dur(); iptalDenetle();
        if (sorun) {
          duzeltme++; dersEkle(sorun.split('\n')[0]);
          console.log(sari('  ◆ Doğrulayıcı tutarsızlık buldu, düzeltiliyor:\n') + soluk(sorun.split('\n').map((x) => '    ' + x).join('\n')));
          mesajlar.push({ role: 'user', content: `[Doğrulayıcı] Son cevabında araç çıktılarıyla desteklenmeyen iddialar var:\n${sorun}\nBunları araçlarla kontrol et, gerekiyorsa düzelt ve doğru sonucu yaz.` });
          continue;
        }
        if (duzeltme === 0 && mesajlar.slice(bas).some((m) => m.role === 'tool')) console.log(soluk('  ✓ doğrulandı'));
      }
      arkaPlanIncele(); return metin;
    }
    // döngü tespiti: aynı araç çağrısı tekrar tekrar
    for (const c of cagrilar) { const k = c.function.name + c.function.arguments; gorulen.set(k, (gorulen.get(k) || 0) + 1); }
    const enCok = Math.max(...cagrilar.map((c) => gorulen.get(c.function.name + c.function.arguments)));
    for (const c of cagrilar) {
      if (iptalIstendi) { mesajlar.push({ role: 'tool', tool_call_id: c.id, name: c.function.name, content: 'Kullanıcı durdurdu, çalıştırılmadı.' }); continue; }
      const ad = c.function.name; const arac = ARACLAR[ad]; let a = {};
      try { a = JSON.parse(c.function.arguments || '{}'); } catch {}
      const kisa = ad === 'Bash' ? (String(a.command ?? '').split('\n').length > 1 ? String(a.command).split('\n')[0] + ` … (+${String(a.command).split('\n').length - 1} satır)` : a.command) : ad === 'TodoWrite' ? '' : (a.file_path ?? a.pattern ?? '') + (a.path ? ' ' + a.path : '');
      if (!SEC.print || SEC.verbose) process.stdout.write(`${yesil('⏺')} ${kalin(ad)}${kisa ? soluk('(' + String(kisa).slice(0, 120) + ')') : ''}\n`);
      if (SEC.format === 'stream-json') console.log(JSON.stringify({ type: 'tool_use', name: ad, input: a }));
      let sonuc;
      if (!arac || SEC.disallowed.includes(ad)) sonuc = 'Bu araç kullanılamaz: ' + ad;
      else if (SEC.mode === 'plan' && !arac.salt) sonuc = 'Plan modunda değişiklik yapılamaz. Planı yaz.';
      else if (!(await izinAl(ad, arac, a))) sonuc = 'Kullanıcı izin vermedi. Başka yol öner ya da ne istediğini sor.';
      else { try { sonuc = String(await arac.calis(a)); } catch (e) { sonuc = 'HATA: ' + e.message; } }
      if ((!SEC.print || SEC.verbose) && ad !== 'TodoWrite') {
        const satirlar = sonuc.split('\n'); const ilk = satirlar.slice(0, 3).map((x) => x.slice(0, 150)).join('\n     ');
        process.stdout.write(soluk(`  ⎿  ${ilk}${satirlar.length > 3 ? `\n     … +${satirlar.length - 3} satır` : ''}\n`));
      }
      if (/^HATA|çıkış kodu [1-9]|SÖZDİZİMİ HATASI/.test(sonuc)) hataSayisi++; else hataSayisi = 0;
      mesajlar.push({ role: 'tool', tool_call_id: c.id, name: ad, content: sonuc });
    }
    if (enCok >= 3 || hataSayisi >= 4) {
      // takıldı: uyar ve bir sonraki 3 adımı daha güçlü (düşünen) modele ver
      console.log(sari(`  ◆ ${enCok >= 3 ? 'Aynı adım tekrarlanıyor' : 'Üst üste hata'}; daha güçlü modele geçiliyor.`));
      mesajlar.push({ role: 'user', content: `[Sistem] ${enCok >= 3 ? 'Aynı araç çağrısını tekrar tekrar yapıyorsun.' : 'Üst üste hata alıyorsun.'} Dur, sorunun kök nedenini düşün, farklı bir yol dene ya da yapamıyorsan nedenini açıkça söyleyip bitir.` });
      uzman = 3; gorulen.clear(); hataSayisi = 0;
    }
  }
  return '(tur sınırına ulaşıldı)';
}

/* ================= oturumu başlat / sürdür ================= */
oturumYeni();
async function oturumSec() {
  let l = oturumlar(), hepsi = false;
  if (!l.length) { l = oturumlar(true); hepsi = true; if (!l.length) { console.log(soluk('Kayıtlı konuşma yok.')); return false; } console.log(soluk('Bu klasörde konuşma yok; tüm klasörlerdekiler:')); }
  l.slice(0, 25).forEach((o, i) => console.log(`  ${kalin(String(i + 1).padStart(2))}  ${soluk(o.id.slice(0, 8))}  ${zaman(o.guncellendi)}  ${String(o.baslik).slice(0, 50)}  ${soluk(o.mesajlar.length + ' mesaj' + (hepsi || o.cwd !== CWD ? ' · ' + o.cwd : ''))}`));
  const c = +(await (etkilesimli ? satirOku('Numara: ') : soruSor('Numara: '))); const o = l[c - 1]; if (!o) return false;
  yukle(o); return true;
}
function yukle(o) {
  // konuşma başka klasörde başladıysa o klasöre geç (dosya işlemleri orada sürer)
  if (o.cwd && o.cwd !== CWD && existsSync(o.cwd)) { try { process.chdir(o.cwd); CWD = o.cwd; } catch {} }
  OTURUM = o; mesajlar = o.mesajlar; if (mesajlar[0]?.role === 'system') mesajlar[0] = sistemMesaji();
  console.log(soluk(`↻ Sürdürülüyor: ${String(o.baslik).slice(0, 60)} (${o.mesajlar.length} mesaj) · klasör: ${CWD}`));
}
let etkilesimli = false;
const kuyruk = []; let mesgul = false;
if (SEC.cont) { const o = oturumlar()[0]; if (o) yukle(o); }
else if (SEC.resume !== null) { const o = SEC.resume ? oturumlar(true).find((x) => x.id.startsWith(SEC.resume)) : null; if (o) yukle(o); else { if (SEC.resume) console.log(sari(`Konuşma bulunamadı: ${SEC.resume}`)); if (!SEC.print) await oturumSec(); } }
if (!mesajlar.length) mesajlar = [sistemMesaji()];

/* ================= tek seferlik (--print) ================= */
if (SEC.print) {
  try { await saglik(); } catch {}
  let istem = SEC.prompt.join(' ');
  // istem verilmediyse borudan oku (echo "..." | fluxverys -p)
  if (!istem && !process.stdin.isTTY) { let g = ''; for await (const p of process.stdin) g += p; istem = g.trim(); }
  if (!istem) { console.error('İstem yok.'); process.exit(1); }
  try {
    const son = await gorev(istem);
    if (SEC.format === 'json') console.log(JSON.stringify({ type: 'result', result: son, session_id: OTURUM.id, usage: OTURUM.kullanim }));
    process.exit(0);
  } catch (e) { console.error('Hata: ' + e.message); process.exit(1); }
}

/* ================= etkileşimli oturum: altta sabit yazma alanı (Claude tarzı) ================= */
// Ekranın alt 4 satırı yazma alanına ayrılır; ajanın çıktısı üstteki kaydırma bölgesinde akar.
// Yazdıklarınız çıktıya karışmaz; çalışma sürerken yazılan mesajlar çalışan işe eklenir.
etkilesimli = true;
const TAM_EKRAN = !!(process.stdin.isTTY && process.stdout.isTTY);
const hamYaz = process.stdout.write.bind(process.stdout);
const E = { H: 0, W: 0, aktif: false, tampon: '', imlec: 0, gecmis: [], gIdx: -1, taslak: '', sonCtrlC: 0 };
const ALT_SATIR = 4;
let bekleyenCozum = null, bekleyenEtiket = null, uyandirici = null;
const gorunur = (x) => String(x).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').length;
function altBilgi() {
  let sol;
  if (SEC.mode === 'bypassPermissions') sol = kirmizi('⏵⏵ izinler atlanıyor');
  else if (SEC.mode !== 'default') sol = sari('⏵⏵ ' + MOD_AD[SEC.mode]) + soluk(' (shift+tab)');
  else sol = soluk('? /help · shift+tab izin modu · ! kabuk · # not');
  const sag = [mesgul ? 'esc durdur' : '', kuyruk.length ? `${kuyruk.length} mesaj sırada` : '', OTURUM?.sonGirdi ? `bağlam %${Math.min(100, Math.round((100 * OTURUM.sonGirdi) / BAGLAM))}` : ''].filter(Boolean).join(' · ');
  return ' ' + sol + (sag ? soluk('  ·  ' + sag) : '');
}
function ciz() {
  if (!E.aktif) return;
  const { H, W } = E;
  const etiket = bekleyenEtiket ?? '> ';
  const genis = Math.max(10, W - gorunur(etiket) - 3);
  const metin = E.tampon.replace(/\n/g, '⏎');
  const bas = Math.max(0, E.imlec - genis + 1);
  const gorunen = metin.slice(bas, bas + genis);
  const yer = !E.tampon ? soluk(bekleyenEtiket ? '' : mesgul ? 'Çalışırken yazabilirsiniz — mesajınız çalışan işe eklenir' : 'Ne yapalım?') : '';
  const cerceve = soluk('─'.repeat(W - 1));
  hamYaz(`\x1b[?25l\x1b[${H - 3};1H\x1b[2K${cerceve}\x1b[${H - 2};1H\x1b[2K${kalin(mavi(etiket))}${gorunen}${yer}\x1b[${H - 1};1H\x1b[2K${cerceve}\x1b[${H};1H\x1b[2K${altBilgi().slice(0, W + 40)}\x1b[${H - 2};${gorunur(etiket) + 1 + (E.imlec - bas)}H\x1b[?25h`);
}
function ekranKur() {
  E.H = process.stdout.rows || 24; E.W = process.stdout.columns || 80;
  hamYaz(`\x1b[${E.H - ALT_SATIR + 1};1H\x1b[J`);           // alttaki 4 satırı temizle
  hamYaz(`\x1b[1;${E.H - ALT_SATIR}r`);                      // kaydırma bölgesi: üst kısım
  hamYaz(`\x1b[${E.H - ALT_SATIR};1H\x1b7`);                 // çıktı imleci bölgenin sonunda
  E.aktif = true; ciz();
}
function ekranBirak() {
  if (!E.aktif) return; E.aktif = false;
  hamYaz(`\x1b[r\x1b[${E.H - ALT_SATIR + 1};1H\x1b[J`);
  try { process.stdin.setRawMode(false); } catch {}
}
if (TAM_EKRAN) {
  // tüm çıktılar üst bölgeye yazılır, ardından yazma alanı yeniden çizilir
  process.stdout.write = (parca, ...r) => { if (!E.aktif) return hamYaz(parca, ...r); hamYaz('\x1b8' + parca + '\x1b7'); ciz(); const cb = r.find((x) => typeof x === 'function'); if (cb) cb(); return true; };
  for (let i = 0; i < ALT_SATIR; i++) hamYaz('\n');            // alt alan için yer aç
  ekranKur();
  process.stdout.on('resize', () => { hamYaz('\x1b[r'); ekranKur(); });
  process.on('exit', ekranBirak);
  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true); process.stdin.resume();
  process.stdin.on('keypress', tusBasildi);
} else {
  // terminal değilse (boru) satır satır oku
  const rlb = readline.createInterface({ input: process.stdin, terminal: false });
  rlb.on('line', (l) => girdiGeldi(l));
  rlb.on('close', () => { girdiGeldi('/exit'); });
}
function girdiGeldi(l) {
  if (bekleyenCozum) { const f = bekleyenCozum; bekleyenCozum = null; bekleyenEtiket = null; f(l); ciz(); return; }
  if (!l.trim()) return;
  kuyruk.push(l);
  if (mesgul) console.log(`\r\x1b[2K${soluk('  ↳')} ${l.replace(/\n/g, ' ').slice(0, 200)} ${soluk('(çalışan işe eklenecek)')}`);
  if (uyandirici) { const u = uyandirici; uyandirici = null; u(); }
  ciz();
}
function sonrakiGirdi() { return kuyruk.length ? Promise.resolve(kuyruk.shift()) : new Promise((ok) => { uyandirici = () => ok(kuyruk.shift()); }); }
function satirOku(soru) { return new Promise((ok) => { bekleyenCozum = ok; bekleyenEtiket = soru; ciz(); }); }
function modDegis() {
  if (SEC.mode === 'bypassPermissions') return;
  SEC.mode = MOD_SIRA[(MOD_SIRA.indexOf(SEC.mode) + 1) % MOD_SIRA.length]; ciz();
}
function durdurHepsi() {
  if (!mesgul && !kontrol && !aktifKomut) return;
  if (!iptalIstendi) console.log('\r\x1b[2K' + sari('  ⎿ Durduruluyor…'));
  iptalIstendi = true;
  if (aktifKomut) aktifKomut.durdur();
  if (kontrol) try { kontrol.abort(); } catch {}
  ciz();
}
function ctrlC() {
  if (mesgul || kontrol || aktifKomut) return durdurHepsi();
  if (E.tampon) { E.tampon = ''; E.imlec = 0; ciz(); return; }
  if (Date.now() - E.sonCtrlC < 2000) cik();
  E.sonCtrlC = Date.now(); console.log(soluk('Çıkmak için tekrar Ctrl+C (ya da /exit)'));
}
function tusBasildi(str, k = {}) {
  const T = E;
  if (k.ctrl && k.name === 'c') return ctrlC();
  if (k.ctrl && k.name === 'd') { if (!T.tampon) cik(); return; }
  if (k.name === 'escape' || (k.meta && !k.name)) return durdurHepsi();
  if (k.name === 'tab' && k.shift) return modDegis();
  if ((k.name === 'return' || k.name === 'enter') && k.meta) { T.tampon = T.tampon.slice(0, T.imlec) + '\n' + T.tampon.slice(T.imlec); T.imlec++; return ciz(); }
  if (k.name === 'return' || k.name === 'enter') {
    let l = T.tampon;
    if (l.endsWith('\\')) { T.tampon = l.slice(0, -1) + '\n'; T.imlec = T.tampon.length; return ciz(); }
    T.tampon = ''; T.imlec = 0; T.gIdx = -1;
    if (l.trim() && !bekleyenCozum) { T.gecmis.push(l); if (T.gecmis.length > 300) T.gecmis.shift(); }
    return girdiGeldi(l);
  }
  if (k.name === 'backspace') { if (T.imlec > 0) { T.tampon = T.tampon.slice(0, T.imlec - 1) + T.tampon.slice(T.imlec); T.imlec--; } return ciz(); }
  if (k.name === 'delete') { T.tampon = T.tampon.slice(0, T.imlec) + T.tampon.slice(T.imlec + 1); return ciz(); }
  if (k.name === 'left') { T.imlec = Math.max(0, T.imlec - 1); return ciz(); }
  if (k.name === 'right') { T.imlec = Math.min(T.tampon.length, T.imlec + 1); return ciz(); }
  if (k.name === 'home' || (k.ctrl && k.name === 'a')) { T.imlec = 0; return ciz(); }
  if (k.name === 'end' || (k.ctrl && k.name === 'e')) { T.imlec = T.tampon.length; return ciz(); }
  if (k.ctrl && k.name === 'u') { T.tampon = T.tampon.slice(T.imlec); T.imlec = 0; return ciz(); }
  if (k.ctrl && k.name === 'w') { const o = T.tampon.slice(0, T.imlec).replace(/\S+\s*$/, ''); T.tampon = o + T.tampon.slice(T.imlec); T.imlec = o.length; return ciz(); }
  if (k.name === 'up') { if (!T.gecmis.length) return; if (T.gIdx === -1) { T.taslak = T.tampon; T.gIdx = T.gecmis.length; } T.gIdx = Math.max(0, T.gIdx - 1); T.tampon = T.gecmis[T.gIdx]; T.imlec = T.tampon.length; return ciz(); }
  if (k.name === 'down') { if (T.gIdx === -1) return; T.gIdx++; if (T.gIdx >= T.gecmis.length) { T.gIdx = -1; T.tampon = T.taslak; } else T.tampon = T.gecmis[T.gIdx]; T.imlec = T.tampon.length; return ciz(); }
  if (k.name === 'tab') {
    if (T.tampon.startsWith('/')) { const h = Object.keys(KOMUTLAR).map((x) => '/' + x).filter((x) => x.startsWith(T.tampon)); if (h.length === 1) { T.tampon = h[0] + ' '; T.imlec = T.tampon.length; } else if (h.length > 1) console.log(soluk('  ' + h.join('  '))); }
    return ciz();
  }
  if (str && !k.ctrl && !k.meta && !/[\x00-\x08\x0b-\x1f\x7f]/.test(str)) {
    const ek = str.replace(/\r\n?/g, '\n');
    T.tampon = T.tampon.slice(0, T.imlec) + ek + T.tampon.slice(T.imlec); T.imlec += ek.length; ciz();
  }
}
function cik() {
  oturumKaydet(); ekranBirak();
  if (OTURUM?.mesajlar?.length > 1) hamYaz(soluk(`Devam etmek için: fluxverys --resume ${OTURUM.id.slice(0, 8)}   (ya da bu klasörde: fluxverys -c)`) + '\n');
  process.exit(0);
}

const KOMUTLAR = {
  help: ['Komutları göster', () => console.log(Object.entries(KOMUTLAR).map(([k, [d]]) => `  ${mavi('/' + k.padEnd(14))} ${d}`).join('\n') + soluk('\n\n  ! komut  → kabukta çalıştır · # not → FLUXVERYS.md\'ye ekle · shift+tab → izin modu · esc → durdur'))],
  clear: ['Konuşmayı temizle, yeni oturum', () => { oturumKaydet(); oturumYeni(); mesajlar = [sistemMesaji()]; console.log(soluk('Yeni konuşma.')); }],
  compact: ['Konuşmayı özetleyip bağlamı küçült', async (v) => {
    const { metin } = await modelCagir([...mesajlar, { role: 'user', content: 'Buraya kadarki konuşmayı, yapılan işleri, değişen dosyaları ve kalan işleri devam edebileceğim şekilde ayrıntılı özetle.' + (v ? ' Odak: ' + v : '') }], { araclarla: false, sessiz: true, maxTokens: 2000 });
    mesajlar = [sistemMesaji(), { role: 'user', content: 'Önceki konuşmanın özeti:\n' + metin }, { role: 'assistant', content: 'Anladım, kaldığımız yerden devam ediyorum.' }]; OTURUM.mesajlar = mesajlar; oturumKaydet();
    console.log(soluk('Konuşma özetlendi.'));
  }],
  context: ['Bağlam kullanımı', () => { const t = Math.round(mesajlar.reduce((x, m) => x + JSON.stringify(m).length, 0) / 3.2); const y = Math.min(100, Math.round((100 * (OTURUM.sonGirdi || t)) / BAGLAM)); console.log(`Bağlam: ~${fmt(OTURUM.sonGirdi || t)} / ${fmt(BAGLAM)} token (%${y})  ${'█'.repeat(Math.round(y / 5)).padEnd(20, '░')}`); }],
  cost: ['Bu oturumun kullanımı', () => kullanimYaz()],
  usage: ['Kullanım istatistikleri', () => kullanimYaz()],
  status: ['Sürüm, bağlantı, model durumu', () => durumYaz()],
  model: ['Modeli göster/değiştir', (v) => { if (v) SEC.model = v; console.log('Model: ' + SEC.model + soluk(' (fluxverys sunucudaki modelleri tek güç olarak kullanır)')); }],
  permissions: ['İzin modu ve izinli araçlar', (v) => { if (v && MOD_AD[v]) SEC.mode = v; console.log(`Mod: ${MOD_AD[SEC.mode]}\nHep izinli: ${[...oturumIzin, ...SEC.allowed].join(', ') || '-'}\nKapalı: ${SEC.disallowed.join(', ') || '-'}\nDeğiştirmek: /permissions default|acceptEdits|plan|bypassPermissions`); }],
  resume: ['Eski bir konuşmaya dön', () => oturumSec()],
  init: ['Projeyi inceleyip FLUXVERYS.md yaz', () => calistir('Bu projeyi incele (Glob/Read ile yapı, paket dosyaları, betikler) ve kök klasöre FLUXVERYS.md yaz: projenin amacı, klasör yapısı, derleme/test/çalıştırma komutları, kod kuralları. Kısa ve işe yarar olsun.')],
  review: ['Değişiklikleri incele (git diff)', () => calistir('git status ve git diff ile mevcut değişiklikleri incele. Hata, eksik, güvenlik sorunu varsa dosya:satır ile listele; yoksa söyle. Değiştirme, yalnız incele.')],
  memory: ['FLUXVERYS.md talimat dosyasını göster', () => { const y = path.join(CWD, 'FLUXVERYS.md'); console.log(existsSync(y) ? soluk(y) + '\n' + readFileSync(y, 'utf8') : 'FLUXVERYS.md yok. /init ile oluşturun ya da "# not" yazın.'); }],
  'add-dir': ['Ek çalışma klasörü ekle', (v) => { if (v) { SEC.addDirs.push(path.resolve(v)); console.log('Eklendi: ' + path.resolve(v)); } }],
  export: ['Konuşmayı dosyaya yaz', (v) => { const y = path.resolve(v || `fluxverys-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`); writeFileSync(y, mesajlar.filter((m) => m.role !== 'system').map((m) => `## ${m.role}\n${m.content}`).join('\n\n')); console.log('Yazıldı: ' + y); }],
  config: ['Ayarları göster', () => config(['list'])],
  doctor: ['Kurulum denetimi', () => doctor()],
  login: ['Sunucuya giriş', () => login()],
  logout: ['Çıkış', () => logout()],
  todos: ['Yapılacaklar listesi', () => console.log(todolar.length ? todolar.map((t) => `  ${t.status === 'completed' ? '☒' : '☐'} ${t.content}`).join('\n') : 'Liste boş.')],
  exit: ['Çık', () => cik()],
  quit: ['Çık', () => cik()],
};
async function calistir(istek) {
  mesgul = true; iptalIstendi = false;
  try { await gorev(istek); }
  catch (e) { if (e.name === 'AbortError') {
    // yarım kalan araç çağrılarına cevap ekle ki konuşma bozulmasın
    const son = [...mesajlar].reverse().find((m) => m.role === 'assistant' && m.tool_calls);
    if (son) for (const c of son.tool_calls) if (!mesajlar.some((m) => m.role === 'tool' && m.tool_call_id === c.id)) mesajlar.push({ role: 'tool', tool_call_id: c.id, name: c.function.name, content: 'Kullanıcı durdurdu.' }); console.log(sari('\n⎿ Durduruldu.')); mesajlar.push({ role: 'assistant', content: '(kullanıcı durdurdu)' }); } else console.log(kirmizi('Hata: ' + e.message)); }
  mesgul = false; iptalIstendi = false; kuyruk.splice(0, kuyruk.length, ...kuyruk.filter((x) => x.trim())); oturumKaydet(); ciz();
}

// karşılama
console.log(`${mor('✻')} ${kalin('Fluxverys')} ${soluk(SURUM)}
${soluk('  /help komutlar · shift+tab izin modu · esc durdur · ! kabuk · # not')}
${soluk('  ' + CWD)}
`);
if (SEC.mode === 'bypassPermissions') console.log(kirmizi('  ⚠ İzinler atlanıyor (--dangerously-skip-permissions): dosya ve komutlar sormadan çalışır.'));
fetch('https://raw.githubusercontent.com/AbdulkadirCansiz/fluxverys-cli/main/package.json', { signal: AbortSignal.timeout(4000) }).then((r) => r.json()).then((p) => {
  const n = (v) => v.split('.').map(Number); const [a, b] = [n(p.version), n(SURUM)];
  if (a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])))) console.log(sari(`  ◆ Yeni sürüm var: ${p.version} (sizde ${SURUM}) — güncellemek için: fluxverys update`));
}).catch(() => {});
saglik().then((s) => { const g = s.guncelleme; if (g?.guncellenen?.length) console.log(yesil(`  ◆ Modeller güncellendi: ${g.guncellenen.map((x) => x.dosya.replace(/\.gguf$/, '')).join(', ')}`)); if (g?.oneriler?.length) console.log(sari(`  ◆ ${g.oneriler.length} yeni model çıktı: ${g.oneriler.slice(0, 3).map((x) => x.depo).join(', ')}${g.oneriler.length > 3 ? '…' : ''}`)); return s; }).then((s) => { if (s.ana !== 'loaded') console.log(soluk(`  (sunucu modeli hazırlıyor: ${s.ana})`)); }).catch((e) => console.log(kirmizi('  Sunucuya ulaşılamadı: ' + e.message)));

if (SEC.prompt.length) { const ilk = SEC.prompt.join(' '); console.log(kalin('> ') + ilk); await calistir(ilk); }

for (;;) {
  if (incelemeNotu) { console.log(sari('◆ Arka plan denetçisi bir şey buldu:\n') + soluk(incelemeNotu.split('\n').map((x) => '  ' + x).join('\n')) + soluk('\n  (bir sonraki mesajınızda ajana iletilecek)')); }
  ciz();
  let g = (await sonrakiGirdi()).trim(); if (!g) continue;
  console.log('\n' + kalin(mavi('> ')) + g.replace(/\n/g, '\n  '));
  if (g.startsWith('!')) { mesgul = true; const s = await ARACLAR.Bash.calis({ command: g.slice(1).trim() }); mesgul = false; console.log(s.replace(/^çıkış kodu \d+\n/, '')); mesajlar.push({ role: 'user', content: `(Kullanıcı kabukta çalıştırdı: ${g.slice(1).trim()})\n${kisalt(s, 4000)}` }); continue; }
  if (g.startsWith('#')) { const y = path.join(CWD, 'FLUXVERYS.md'); appendFileSync(y, (existsSync(y) ? '\n' : '# Proje talimatı\n\n') + '- ' + g.slice(1).trim() + '\n'); console.log(soluk('FLUXVERYS.md\'ye eklendi.')); continue; }
  if (g.startsWith('/')) {
    const [k, ...r] = g.slice(1).split(' '); const kom = KOMUTLAR[k];
    if (!kom) { console.log(soluk('Bilinmeyen komut. /help')); continue; }
    try { await kom[1](r.join(' ').trim()); } catch (e) { console.log(kirmizi('Hata: ' + e.message)); }
    continue;
  }
  await calistir(g);
}
