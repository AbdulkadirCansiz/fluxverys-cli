# Fluxverys CLI

Kendi sunucunuzda çalışan yerel yapay zekâ modelleriyle terminalden kod yazan ajan. Proje klasörünüzde açılır; dosyaları okur, yazar, düzenler, kodda arama yapar, komut çalıştırır (test, derleme, git) ve sonucu doğrular.

Arkada tek bir model yok: sunucudaki modeller "fluxverys" adı altında birleşir.

| Model adı | Ne yapar |
|---|---|
| `fluxverys` | Otomatik: işe göre modeli seçer (varsayılan) |
| `fluxverys-hizli` | Hızlı kod ve araç modeli |
| `fluxverys-derin` | Büyük model, önce düşünür; zor işler için |
| `fluxverys-konsey` | Birkaç model aynı soruyu ayrı ayrı cevaplar, en güçlüsü birleştirip tek cevap yazar (yavaş) |

## Kurulum

Node.js 18 veya üstü gerekir. Başka bağımlılık yok.

```bash
npm install -g github:AbdulkadirCansiz/fluxverys-cli
```

Kurmadan denemek için:

```bash
npx github:AbdulkadirCansiz/fluxverys-cli
```

## İlk ayar

```bash
fluxverys giris
```

Sunucu adresini ve anahtarı sorar, `~/.fluxverys/ayar.json` dosyasına kaydeder. Ortam değişkeniyle de verilebilir: `FLUXVERYS_ADRES`, `FLUXVERYS_ANAHTAR`, `FLUXVERYS_MODEL`.

## Kullanım

```bash
cd projem
fluxverys                       # etkileşimli oturum
fluxverys -p "testleri çalıştır, kırılanları düzelt" -y   # tek görev
fluxverys -m fluxverys-derin    # model seçerek aç
```

Dosya yazma, düzenleme ve komut çalıştırma için her seferinde izin sorar: `e` evet, `h` hayır, `t` bu oturumda hepsine evet. `-y` ile hiç sormaz.

Oturum içi komutlar:

| Komut | |
|---|---|
| `/model <ad>` | Modeli değiştir |
| `/modeller` | Sunucudaki modelleri listele |
| `/konsey <soru>` | Soruyu birden çok modele sorup birleşik cevap al |
| `/temizle` | Konuşmayı sıfırla |
| `/cikis` | Çık |

Ctrl+C çalışan cevabı durdurur. Çok satırlı yazmak için satır sonuna `\` koyun.

Proje klasöründe `FLUXVERYS.md` (yoksa `CLAUDE.md` veya `AGENTS.md`) varsa, içindeki talimatlar her oturumda ajana verilir.

## Araçlar

`dosya_oku`, `dosya_yaz`, `dosya_duzenle`, `listele` (glob), `ara` (regex), `komut` (Linux/macOS'ta bash, Windows'ta PowerShell).

## Sunucu tarafı

CLI, OpenAI uyumlu `/v1/chat/completions` ve `/v1/models` uçlarını konuşur. Sunucuda llama.cpp (router modu) ve önünde "fluxverys" model adlarını gerçek modellere yönlendiren küçük bir kapı çalışır. Anahtarı yalnız sunucu yöneticisi verir.
