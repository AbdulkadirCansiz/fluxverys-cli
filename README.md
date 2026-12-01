# Fluxverys CLI

Kendi sunucunuzda çalışan yerel yapay zekâ modelleriyle terminalden kod yazan ajan. Proje klasörünüzde açılır; dosyaları okur, yazar, düzenler, kodda arama yapar, komut çalıştırır, projeyi sıfırdan kurar ve testlerle doğrular. Komutları ve bayrakları Claude Code CLI ile aynı mantıktadır.

Arkada tek bir model yok: sunucudaki modeller **fluxverys** adı altında birlikte çalışır. Ana model ekran kartında sürekli hazır durur (ilk cevap beklemesiz), yanında bir denetçi model yaptığınız değişiklikleri arka planda inceler ve hata bulursa haber verir.

## Kurulum

Node.js 18 veya üstü gerekir. Başka bağımlılık yok.

```bash
npm install -g github:AbdulkadirCansiz/fluxverys-cli
```

Linux'ta "EACCES" hatası alırsanız npm'in genel klasörünü kendi kullanıcınıza alın (bir kez):

```bash
npm config set prefix ~/.npm-global
echo 'export PATH=~/.npm-global/bin:$PATH' >> ~/.bashrc && source ~/.bashrc
npm install -g github:AbdulkadirCansiz/fluxverys-cli
```

## Başlangıç

```bash
fluxverys login        # sunucu adresi + anahtar
cd projem
fluxverys              # etkileşimli oturum
```

## Komut satırı

| Komut | |
|---|---|
| `fluxverys` | Etkileşimli oturum |
| `fluxverys "istem"` | İstemle başlayan etkileşimli oturum |
| `fluxverys -p "istem"` | Tek seferlik çalış, yazdır, çık |
| `cat dosya \| fluxverys -p "açıkla"` | Boru ile girdi |
| `fluxverys -c` | Bu klasördeki son konuşmayı sürdür |
| `fluxverys -r [oturum]` | Bir konuşmayı seçip sürdür |
| `fluxverys login` / `logout` | Giriş / çıkış |
| `fluxverys usage` | Kullanım istatistikleri |
| `fluxverys status` | Bağlantı ve model durumu |
| `fluxverys doctor` | Kurulum denetimi |
| `fluxverys update` | Son sürüme güncelle |
| `fluxverys config get\|set\|list` | Ayarlar |

| Bayrak | |
|---|---|
| `--dangerously-skip-permissions` | Hiç izin sormadan çalış |
| `--permission-mode <mod>` | `default`, `acceptEdits`, `plan`, `bypassPermissions` |
| `--output-format <biçim>` | `text`, `json`, `stream-json` (-p ile) |
| `--max-turns <n>` | En fazla araç turu (-p ile) |
| `--allowedTools "Bash Edit"` | Bu araçlar için izin sorma |
| `--disallowedTools "Bash"` | Araçları kapat |
| `--add-dir <klasör>` | Ek çalışma klasörü |
| `--system-prompt` / `--append-system-prompt` | Sistem talimatı |
| `--verbose`, `-v`, `-h` | Ayrıntı, sürüm, yardım |

## Oturum içi

| Komut | |
|---|---|
| `/help` | Komutlar |
| `/clear` | Yeni konuşma |
| `/compact [odak]` | Konuşmayı özetleyip bağlamı küçült |
| `/context` | Bağlam doluluğu |
| `/usage`, `/cost` | Kullanım |
| `/status` | Durum |
| `/model` | Model |
| `/permissions [mod]` | İzin modu |
| `/resume` | Eski konuşmaya dön |
| `/init` | Projeyi inceleyip FLUXVERYS.md yaz |
| `/review` | Git değişikliklerini incele |
| `/memory` | FLUXVERYS.md'yi göster |
| `/add-dir`, `/export`, `/config`, `/doctor`, `/todos` | |
| `/login`, `/logout`, `/exit` | |

- `! komut` — kabukta doğrudan çalıştır (çıktısı ajana da iletilir)
- `# not` — FLUXVERYS.md'ye kalıcı not ekle
- **Shift+Tab** — izin modu: varsayılan → düzenlemeleri kabul et → plan modu
- **Esc** veya **Ctrl+C** — çalışan cevabı durdur
- Satır sonuna `\` koyarak çok satırlı yazın

Proje klasöründe `FLUXVERYS.md` (yoksa `CLAUDE.md` veya `AGENTS.md`) varsa talimatlar her oturumda ajana verilir. `~/.fluxverys/FLUXVERYS.md` tüm projeler için geçerlidir.

## Araçlar

`Read`, `Write`, `Edit`, `Glob`, `Grep`, `Bash` (Windows'ta PowerShell), `TodoWrite`.

## Sunucu tarafı

CLI, OpenAI uyumlu `/v1/chat/completions` ucunu konuşur. Sunucuda llama.cpp (router modu) ve önünde "fluxverys" adını gerçek modellere yönlendiren, modelleri sıcak tutan küçük bir kapı çalışır. Anahtarı sunucu yöneticisi verir.
