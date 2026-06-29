# 🤖 Telegram Multi-Agent AI Bot

Bot Telegram AI dengan DeepSeek R1 (reasoning) + Hermes 3 (eksekutor) + OpenRouter.

## 🚀 Deploy ke Railway.com

### Prasyarat
1. Akun [Railway](https://railway.app/) (login via GitHub)
2. Repository GitHub untuk project ini

### Langkah Deployment

#### 1. Push ke GitHub
```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/username/telegram-bot.git
git push -u origin main
```

#### 2. Deploy di Railway
1. Buka [Railway.app](https://railway.app/)
2. Klik **New Project** → **Deploy from GitHub repo**
3. Pilih repository yang sudah di-push
4. Railway akan otomatis mendeteksi Node.js dan menjalankan `npm install` + `npm start`

#### 3. Set Environment Variables
Di Railway Dashboard, pergi ke tab **Variables** dan tambahkan:

| Variable | Value |
|----------|-------|
| `TELEGRAM_BOT_TOKEN` | Token bot Telegram Anda |
| `DEEPSEEK_API_KEY` | API Key DeepSeek |
| `OPENROUTER_API_KEY` | API Key OpenRouter |

> ⚠️ **Jangan commit file `.env` ke GitHub!** File ini sudah di-`.gitignore`.

#### 4. Bot Online 24/7
- Railway akan menjaga bot tetap hidup
- Jika bot crash/error, Railway akan restart otomatis (max 10x retry)
- Bot tidak akan sleep karena `"sleepApplication": false` di `railway.json`

### Struktur File
```
├── index.js          # Main bot code + health-check server
├── package.json      # Dependencies & start script
├── railway.json      # Konfigurasi deployment Railway
├── .gitignore        # Ignore node_modules & .env
├── .env              # Environment variables (local only!)
└── README.md         # Dokumentasi ini
```

### Catatan
- Bot menggunakan **long-polling** (bukan webhook), jadi tidak perlu domain/SSL
- Health-check server berjalan di port `$PORT` (otomatis dari Railway) agar Railway tahu bot masih hidup
- Semua environment variable sensitif sudah diamankan dan tidak akan ter-commit ke GitHub
