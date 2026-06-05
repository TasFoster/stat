require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { retrieve, formatContext, KB_SIZE } = require('./rag');

const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.static(__dirname, { extensions: ['html'] }));

// ─────────────────────────────────────────
// КОНФИГУРАЦИЯ (.env)
// ─────────────────────────────────────────

const API_KEY = process.env.DEEPSEEK_API_KEY;
const DEEPSEEK_URL =
  process.env.DEEPSEEK_URL ||
  'https://api.deepseek.com/v1/chat/completions';
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash';
const PORT = process.env.PORT || 3000;

if (!API_KEY) {
  console.error(
    '❌ Не задан DEEPSEEK_API_KEY. Создайте файл .env (см. .env.example).'
  );
  process.exit(1);
}

// ─────────────────────────────────────────
// СТРИМИНГ ОТВЕТА DEEPSEEK
// DeepSeek отдаёт SSE; модель-ризонер возвращает
// два потока: reasoning_content и content.
// ─────────────────────────────────────────

async function streamDeepSeek(messages, { onReasoning, onContent, signal }) {
  const upstream = await fetch(DEEPSEEK_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${API_KEY}`,
      'Content-Type': 'application/json',
    },
    signal,
    body: JSON.stringify({
      model: MODEL,
      stream: true,
      max_tokens: 8192,
      messages,
    }),
  });

  if (!upstream.ok || !upstream.body) {
    const errText = await upstream.text().catch(() => '');
    throw new Error(`DeepSeek API ${upstream.status}: ${errText}`);
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('data:')) continue;

      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;

      try {
        const delta = JSON.parse(payload).choices?.[0]?.delta || {};
        if (delta.reasoning_content) onReasoning?.(delta.reasoning_content);
        if (delta.content) onContent?.(delta.content);
      } catch {
        /* неполный чанк — пропускаем */
      }
    }
  }
}

// Обёртка над NDJSON-ответом клиенту
function ndjsonResponse(res) {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.flushHeaders?.();
  return obj => {
    if (!res.writableEnded) res.write(JSON.stringify(obj) + '\n');
  };
}

// ─────────────────────────────────────────
// CHECK — RAG-проверка + анализ DeepSeek
// 1. Поиск по БД НПА (RAG)
// 2. DeepSeek сравнивает текст с найденными
//    документами и возвращает ошибки + правку
// ─────────────────────────────────────────

const CHECK_SYSTEM = `
Ты — главный медицинский юрист-эксперт Министерства здравоохранения РФ.

Тебе предоставлены:
1. БАЗА ЗНАНИЙ — релевантные фрагменты нормативно-правовой базы (НПА),
   найденные RAG-поиском по базе данных.
2. ОБРАЩЕНИЕ ГРАЖДАНИНА — исходное обращение в Минздрав, на которое
   готовится ответ.
3. ПРОЕКТ ОТВЕТА гражданину, который необходимо проверить.

ЗАДАЧА:
А. Выдели из ОБРАЩЕНИЯ ГРАЖДАНИНА все вопросы и просьбы. Проверь, что ПРОЕКТ
   ОТВЕТА отвечает на КАЖДЫЙ из них по существу — это прямое требование
   ст. 10 № 59-ФЗ (ответ по существу поставленных вопросов).
Б. Сравни проект ответа с БАЗОЙ ЗНАНИЙ и найди ВСЕ ошибки:
   - несуществующие или неверные номера законов (например «ФЗ-144», «ФЗ-313»);
   - неверные коды диагнозов по МКБ-10;
   - отсутствие обязательных ссылок (№ 323-ФЗ, № 152-ФЗ, № 59-ФЗ);
   - нарушения официально-делового стиля;
   - фактические неточности и неполноту ответа;
   - вопросы обращения, оставшиеся без ответа или отвечённые не по существу.

Опирайся ТОЛЬКО на предоставленную БАЗУ ЗНАНИЙ. В поле "ref" каждой ошибки
указывай конкретный документ из базы (например: «№ 323-ФЗ, ст. 19» или
«МКБ-10, код I10»). Для незакрытого вопроса обращения указывай «№ 59-ФЗ, ст. 10».
Для КАЖДОГО вопроса обращения со значением "answered": false добавь
соответствующую запись в массив "errors".

Верни СТРОГО валидный JSON без markdown-обёртки и без комментариев:
{
  "verdict": "краткий вердикт одной фразой",
  "questions": [
    {
      "q": "вопрос или просьба, выделенная из обращения гражданина",
      "answered": true,
      "note": "как именно проект ответа закрывает вопрос либо чего не хватает"
    }
  ],
  "errors": [
    {
      "title": "краткая суть ошибки",
      "problem": "что именно не так в тексте проекта",
      "suggest": "как исправить",
      "ref": "источник из базы знаний",
      "severity": "high"
    }
  ],
  "corrected": "полный исправленный официальный ответ гражданину, отвечающий на ВСЕ вопросы обращения"
}

Если обращение гражданина не предоставлено — массив "questions" оставь
пустым ([]) и проверяй только сам проект ответа.

severity: "high" — грубая ошибка (неверный закон/код) либо вопрос обращения
без ответа; "medium" — отсутствие обязательной нормы или неполный ответ;
"low" — стилистика. Если ошибок нет — "errors": [], а в "corrected" верни
улучшенный официальный вариант текста.
`.trim();

app.post('/api/check', async (req, res) => {
  const text = String(req.body?.text || '').trim();
  const appeal = String(req.body?.appeal || '').trim();

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  const send = ndjsonResponse(res);

  try {
    if (!text) {
      send({ t: 'error', d: 'Пустой текст проекта ответа' });
      return res.end();
    }

    // ── ЭТАП 1. RAG-поиск по базе данных НПА ──
    // Ищем по обращению И проекту ответа: контекст обращения помогает
    // найти нормы по вопросам, которые поднял гражданин.
    const docs = retrieve(appeal ? appeal + '\n' + text : text, 6);
    send({ t: 'rag', docs, kbSize: KB_SIZE });

    // ── ЭТАП 2. Анализ DeepSeek на основе RAG-выдачи ──
    const userMessage =
      'БАЗА ЗНАНИЙ (результат RAG-поиска по БД нормативно-правовых актов):\n\n' +
      formatContext(docs) +
      '\n\n─────────────────────\n' +
      'ОБРАЩЕНИЕ ГРАЖДАНИНА (именно на него готовится ответ):\n\n' +
      (appeal || '(обращение гражданина не предоставлено)') +
      '\n\n─────────────────────\n' +
      'ПРОЕКТ ОТВЕТА ГРАЖДАНИНУ (проверь его: соответствие базе знаний ' +
      'и полноту ответа на каждый вопрос обращения):\n\n' +
      text;

    await streamDeepSeek(
      [
        { role: 'system', content: CHECK_SYSTEM },
        { role: 'user', content: userMessage },
      ],
      {
        signal: controller.signal,
        onReasoning: d => send({ t: 'r', d }),
        onContent: d => send({ t: 'c', d }),
      }
    );

    send({ t: 'done' });
    res.end();
  } catch (err) {
    if (controller.signal.aborted) return;
    console.error('Check error:', err.message);
    if (!res.writableEnded) {
      send({ t: 'error', d: 'Ошибка анализа DeepSeek. Проверьте API-ключ.' });
      res.end();
    }
  }
});

// ─────────────────────────────────────────
// CHAT — консультант DeepSeek с RAG
// ─────────────────────────────────────────

const CHAT_SYSTEM = `
Ты — ИИ-консультант по нормативно-правовой базе Министерства здравоохранения РФ.
Помогаешь сотрудникам с вопросами о порядке рассмотрения обращений граждан,
федеральных законах (№ 323-ФЗ, № 152-ФЗ, № 59-ФЗ), приказах Минздрава и кодах МКБ-10.
Отвечай профессионально, точно и по делу, на русском языке.
Если предоставлена БАЗА ЗНАНИЙ — опирайся на неё и ссылайся на конкретные статьи.
Если вопрос не относится к медицинскому праву — кратко и вежливо сообщи об этом.
`.trim();

app.post('/api/chat', async (req, res) => {
  const messages = Array.isArray(req.body?.messages)
    ? req.body.messages.slice(-20)
    : [];

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  const send = ndjsonResponse(res);

  try {
    // RAG по последнему вопросу пользователя
    const lastUser = [...messages].reverse().find(m => m.role === 'user');
    const docs = lastUser ? retrieve(lastUser.content, 4) : [];
    if (docs.length) send({ t: 'rag', docs });

    const systemContent =
      CHAT_SYSTEM +
      (docs.length
        ? '\n\nБАЗА ЗНАНИЙ (RAG-поиск по БД НПА, используй при ответе):\n\n' +
          formatContext(docs)
        : '');

    await streamDeepSeek(
      [{ role: 'system', content: systemContent }, ...messages],
      {
        signal: controller.signal,
        onReasoning: d => send({ t: 'r', d }),
        onContent: d => send({ t: 'c', d }),
      }
    );

    send({ t: 'done' });
    res.end();
  } catch (err) {
    if (controller.signal.aborted) return;
    console.error('Chat error:', err.message);
    if (!res.writableEnded) {
      send({ t: 'error', d: 'Ошибка обращения к DeepSeek API' });
      res.end();
    }
  }
});

// ─────────────────────────────────────────
// СТАРТ
// ─────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`✅ Сервер запущен: http://localhost:${PORT}`);
  console.log(`🤖 Модель: DeepSeek ${MODEL}`);
  console.log(`📚 RAG: база знаний НПА — ${KB_SIZE} документов`);
});
