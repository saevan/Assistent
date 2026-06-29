require('dotenv').config();
const { Telegraf } = require('telegraf');
const OpenAI = require('openai');
const axios = require('axios');
const pdfParse = require('pdf-parse');
const gsearch = require('googlethis');
const cheerio = require('cheerio');
const http = require('http');

// Health-check server untuk Railway
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
    if (req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('Bot is running!');
    } else if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', uptime: process.uptime() }));
    } else {
        res.writeHead(404);
        res.end();
    }
}).listen(PORT, () => {
    console.log(`Health-check server running on port ${PORT}`);
});

const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);

const deepSeek = new OpenAI({
    baseURL: 'https://api.deepseek.com',
    apiKey: process.env.DEEPSEEK_API_KEY
});

const openRouter = new OpenAI({
    baseURL: 'https://openrouter.ai/api/v1',
    apiKey: process.env.OPENROUTER_API_KEY
});

const chatHistories = {};

async function handleConversation(ctx, userMessage, chatId) {
    if (!chatHistories[chatId]) {
        chatHistories[chatId] = [
            { msg: { role: 'system', content: 'Anda adalah Sang Thinker (DeepSeek R1). Analisis masalah user. Jika dia meminta kode program atau rangkuman data, berikan secara utuh agar Asisten eksekutor bisa menjadikannya File.' }, timestamp: Date.now() }
        ];
    }

    const twoDaysAgo = Date.now() - (2 * 24 * 60 * 60 * 1000);
    chatHistories[chatId] = chatHistories[chatId].filter(history =>
        history.msg.role === 'system' || history.timestamp >= twoDaysAgo
    );

    chatHistories[chatId].push({ msg: { role: 'user', content: userMessage }, timestamp: Date.now() });

    try {
        ctx.sendChatAction('typing');
        const apiMessages = chatHistories[chatId].map(h => h.msg);

        // Tahap 1: Deepseek Reasoning
        const dsCompletion = await deepSeek.chat.completions.create({
            model: 'deepseek-reasoner',
            messages: apiMessages
        });

        const dsMessage = dsCompletion.choices[0].message;
        let dsContent = dsMessage.content || "";

        // Tahap 2: Eksekusi melalui Nous Hermes (via JSON terstruktur)
        let hermesMessages = [
            {
                role: "system", content: 'Anda adalah Agen Eksekutor. Seorang analis telah memecahkan masalah.\n\nTUGAS ANDA - Output JSON dalam blok kode ```json ... ``` :\n\n1. BUAT FILE: Jika analis menulis kode ATAU user minta file dibuat:\n   { "type": "file", "filename": "nama.ext", "content": "isi", "message": "pesan" }\n\n2. GOOGLE SEARCH: Jika user minta cari sesuatu di internet:\n   { "type": "search", "query": "kata kunci pencarian", "message": "pesan opsional" }\n\n3. BUKA WEBSITE: Jika user minta buka link/web tertentu:\n   { "type": "browse", "url": "https://...", "message": "pesan opsional" }\n\n4. BIASA: Jika tidak ada di atas, balas langsung dengan kata-kata biasa.\n\nPENTING: Hanya reply dengan 1 blok json. Jika tidak ada perintah spesial, bicara biasa saja.'
            },
            { role: "user", content: `REQUEST USER: ${userMessage}\n\nHASIL PIKIRAN SANG OTAK:\n${dsContent}\n\nBerdasarkan itu, tolong eksekusi perintahnya atau balas user.` }
        ];

        const orCompletion = await openRouter.chat.completions.create({
            model: 'nousresearch/hermes-3-llama-3.1-405b',
            messages: hermesMessages
        });

        let finalReply = orCompletion.choices[0].message.content || "";

        // Proses JSON commands dari Nous Hermes - coba match berbagai format
        let jsonMatch = finalReply.match(/```json\s*([\s\S]*?)```/);
        if (!jsonMatch) {
            jsonMatch = finalReply.match(/\{[\s\S]*?"type"\s*:\s*"(file|search|browse)"[\s\S]*?\}/);
        }
        if (jsonMatch) {
            try {
                const cmd = JSON.parse(jsonMatch[1]);

                // 1. CREATE FILE
                if (cmd.type === "file" && cmd.filename && cmd.content) {
                    const buffer = Buffer.from(cmd.content, 'utf8');
                    await ctx.replyWithDocument({ source: buffer, filename: cmd.filename });
                    finalReply = cmd.message || "📄 File berhasil dikirim!";
                }
                // 2. GOOGLE SEARCH
                else if (cmd.type === "search" && cmd.query) {
                    try {
                        const searchRes = await gsearch.search(cmd.query, { page: 0, safe: false });
                        let searchText = `📌 *Hasil Pencarian:* ${cmd.query}\n\n`;
                        if (searchRes.results && searchRes.results.length > 0) {
                            searchRes.results.slice(0, 5).forEach((r, i) => {
                                searchText += `${i + 1}. [${r.title}](${r.url})\n`;
                                searchText += `   ${(r.description || '').substring(0, 200)}\n\n`;
                            });
                        } else {
                            searchText += "Tidak ada hasil ditemukan.\n";
                        }
                        if (searchText.length > 3500) searchText = searchText.substring(0, 3500) + "\n\n[...terpotong]";
                        await ctx.reply(searchText, { parse_mode: 'Markdown' });
                        finalReply = cmd.message || `✅ Hasil pencarian untuk "${cmd.query}" sudah dikirim di atas.`;
                    } catch (e) {
                        finalReply = `❌ Gagal search: ${e.message}`;
                    }
                }
                // 3. BROWSE WEBSITE (with rich metadata extraction)
                else if (cmd.type === "browse" && cmd.url) {
                    try {
                        const webRes = await axios.get(cmd.url, {
                            timeout: 15000,
                            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
                        });
                        const $ = cheerio.load(webRes.data);

                        // Extract metadata / Open Graph
                        let metaTitle = $('meta[property="og:title"]').attr('content') || $('title').text() || '';
                        let metaDesc = $('meta[property="og:description"]').attr('content') || $('meta[name="description"]').attr('content') || '';
                        let metaSite = $('meta[property="og:site_name"]').attr('content') || '';

                        let result = `📄 *${metaTitle || 'Halaman Web'}*\n`;
                        if (metaSite) result += `🏷️ *Sumber:* ${metaSite}\n`;
                        result += `🔗 ${cmd.url}\n\n`;
                        if (metaDesc) result += `*Deskripsi:* ${metaDesc}\n\n`;

                        // Extract body text
                        $('script, style, nav, footer, header, iframe, img, svg, noscript').remove();
                        let bodyText = $('body').text().replace(/\s+/g, ' ').trim();

                        // For YouTube, also get video info
                        if (cmd.url.includes('youtube.com') || cmd.url.includes('youtu.be')) {
                            const views = $('meta[itemprop="interactionCount"]').attr('content') || '';
                            const duration = $('meta[itemprop="duration"]').attr('content') || '';
                            const channel = $('link[itemprop="name"]').attr('content') || $('span[itemprop="author"]').text().trim() || '';
                            if (views) result += `👁️ *Views:* ${views}\n`;
                            if (duration) result += `⏱️ *Durasi:* ${duration}\n`;
                            if (channel) result += `📺 *Channel:* ${channel}\n`;
                            result += `\n`;
                        }

                        let contentText = bodyText.substring(0, 3000);
                        if (contentText.length < 50) contentText = "Halaman ini tidak mengandung teks yang bisa dibaca (mungkin perlu JavaScript).";
                        result += contentText;

                        if (result.length > 4000) result = result.substring(0, 4000) + "\n\n[...terpotong]";
                        await ctx.reply(result, { parse_mode: 'Markdown' });
                        finalReply = cmd.message || `✅ Informasi dari ${cmd.url} sudah dikirim di atas.`;
                    } catch (e) {
                        finalReply = `❌ Gagal membuka website: ${e.message}`;
                    }
                }
            } catch (e) {
                console.error('Gagal parse JSON command:', e.message);
            }
        }

        // Simpan hasil akhir ke sejarah
        chatHistories[chatId].push({ msg: { role: 'assistant', content: finalReply }, timestamp: Date.now() });

        if (finalReply && finalReply.trim().length > 0) {
            if (finalReply.length > 4000) {
                await ctx.reply(finalReply.substring(0, 4000) + "...\n\n[Terpotong Limit Chat]");
            } else {
                await ctx.reply(finalReply);
            }
        }

    } catch (error) {
        console.error('Error saat orchestrator API:', error);
        ctx.reply('Maaf, terjadi kesalahan saat memproses permintaan Anda.');
    }
}

bot.on('text', async (ctx) => {
    return handleConversation(ctx, ctx.message.text, ctx.chat.id);
});

bot.on('document', async (ctx) => {
    const document = ctx.message.document;
    const chatId = ctx.chat.id;
    const mimeType = document.mime_type;
    const caption = ctx.message.caption || "";

    if (mimeType !== 'text/plain' && mimeType !== 'application/pdf' && mimeType !== 'text/csv' && !document.file_name.endsWith('.js') && !document.file_name.endsWith('.py')) {
        return ctx.reply("Maaf, format file tidak didukung secara langsung (Gunakan format populer seperti teks/pdf/csv/skrip kode sumber).");
    }

    try {
        await ctx.reply(`📥 Mulai mengunduh dan membaca: ${document.file_name}...`);

        const fileLink = await ctx.telegram.getFileLink(document.file_id);
        const response = await axios.get(fileLink.href, { responseType: 'arraybuffer' });

        let fileText = "";
        if (mimeType === 'application/pdf') {
            const pdfData = await pdfParse(response.data);
            fileText = pdfData.text;
        } else {
            fileText = response.data.toString('utf8');
        }

        if (fileText.length > 25000) {
            fileText = fileText.substring(0, 25000) + "\n\n[... dipotong karena terlalu panjang untuk Token limit]";
        }

        const promptAttachment = `[Telah dikirim file: ${document.file_name}]\n\nIsi Dokumen:\n${fileText}\n\nPesan instruksi tambahan dari pengguna: ${caption}`;

        return handleConversation(ctx, promptAttachment, chatId);
    } catch (err) {
        console.error('Error saat proses file:', err);
        return ctx.reply(`Gagal mengunduh atau membaca file. Error: ${err.message || 'server gagal parse'}`);
    }
});

bot.start((ctx) => {
    ctx.reply('Halo! Saya adalah asisten AI Anda. Saya bisa membantu menjawab pertanyaan, mencari informasi di internet, membuka website, membaca file, dan membuat file untuk Anda.');
});

bot.launch().then(() => {
    console.log('Orchestrator Multi-Agent Bot is running...');
}).catch((err) => {
    console.error('Failed to start bot:', err);
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
